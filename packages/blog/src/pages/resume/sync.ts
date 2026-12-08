import { CloudError, cloudRequest } from '@/cloud/api';
import {
  emptyResume,
  sameResume,
  validResumeState,
  validStoredResume,
  validateResume,
  type ResumeResponse,
  type ResumeState,
  type StoredResume,
} from './model';

type Status = 'saved' | 'pending' | 'saving' | 'error' | 'conflict';
export interface ResumeView<T = ResumeState> {
  state: T;
  status: Status;
  error: string;
  recoveryError: string;
  updatedAt: string | null;
}
interface Mutation {
  expectedUserId: string;
  baseRevision: number;
  mutationId: string;
  state: StoredResume;
}
export const resumeDraftKey = (user: string) => `dblog-resume-v1:${user}`;

export class ResumeSession<T extends StoredResume = ResumeState> {
  view: ResumeView<T>;
  private revision: number;
  private pending: Mutation | null = null;
  private dirty = false;
  private live = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstDirty = 0;
  private attempts = 0;
  private request: Promise<boolean> | null = null;
  private controller: AbortController | null = null;
  private baseState: T | null;
  private rebases = 0;
  private resolving = false;
  get userId() {
    return this.user;
  }

  constructor(
    private user: string,
    remote: ResumeResponse<StoredResume>['resume'],
    private notify: (view: ResumeView<T>) => void,
    private unauthorized: () => void,
    restore = true,
    private format: {
      normalize: (state: StoredResume | null) => T;
      valid: (state: unknown) => boolean;
      same: (a: T, b: T) => boolean;
      merge?: (base: T, local: T, remote: T, preferLocal?: boolean) => T | null;
    } = {
      normalize: (state) => (state ?? emptyResume()) as T,
      valid: validResumeState,
      same: (a, b) => sameResume(a as ResumeState, b as ResumeState),
    },
  ) {
    this.revision = remote.revision;
    this.baseState = format.normalize(remote.state);
    this.view = {
      state: format.normalize(remote.state),
      status: 'saved',
      error: '',
      recoveryError: '',
      updatedAt: remote.updatedAt,
    };
    if (!restore) return;
    try {
      const raw = localStorage.getItem(resumeDraftKey(user));
      if (!raw) return;
      const draft = JSON.parse(raw);
      if (
        !validStoredResume(draft.state) ||
        !Number.isSafeInteger(draft.revision) ||
        draft.revision < 0 ||
        (draft.pending &&
          (!validStoredResume(draft.pending.state) ||
            draft.pending.expectedUserId !== user ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              draft.pending.mutationId,
            ) ||
            draft.pending.baseRevision !== draft.revision))
      )
        throw new Error('invalid draft');
      this.view.state = format.normalize(draft.state);
      this.revision = draft.revision;
      this.pending = draft.pending ?? null;
      this.baseState =
        draft.baseState && format.valid(draft.baseState)
          ? draft.baseState
          : draft.revision === remote.revision
            ? format.normalize(remote.state)
            : null;
      this.dirty = true;
      // A save may have committed before the browser closed; equal contents need no replay or conflict.
      if (format.same(this.view.state, format.normalize(remote.state)) && !this.pending) {
        this.revision = remote.revision;
        this.baseState = format.normalize(remote.state);
        this.dirty = false;
        this.persist();
        return;
      }
      this.view.status = this.revision !== remote.revision && !this.pending ? 'conflict' : 'pending';
      if (this.view.status === 'conflict' && this.reconcile(remote)) return;
      if (this.view.status === 'conflict')
        this.view.error = '云端已有新版本。本机草稿已保留，请下载备份后读取云端版本。';
    } catch {
      this.view.recoveryError = '本机恢复草稿无法读取，请核对云端内容后继续。';
    }
  }
  start() {
    if (this.dirty && this.view.status !== 'conflict') this.schedule();
  }
  private emit() {
    if (this.live) this.notify({ ...this.view });
  }
  private persist() {
    try {
      if (this.hasChanges())
        localStorage.setItem(
          resumeDraftKey(this.user),
          JSON.stringify({
            state: this.view.state,
            revision: this.revision,
            pending: this.pending,
            baseState: this.baseState,
          }),
        );
      else localStorage.removeItem(resumeDraftKey(this.user));
      this.view.recoveryError = '';
    } catch {
      this.view.recoveryError = '浏览器无法保留恢复草稿，请等待云端保存完成或下载备份后再离开。';
    }
  }
  update(value: string | T) {
    if (typeof value === 'string' && this.view.state.version !== 1) return;
    const state = typeof value === 'string' ? { ...this.view.state, markdown: value } : value;
    if (!this.live || this.format.same(state, this.view.state)) return;
    if (!this.format.valid(state)) {
      this.view.error = '定稿格式不正确：最多 50 份、每份 10 万字，总正文 100 万字；每份最多 100 条评论。';
      this.emit();
      return;
    }
    this.view.state = state;
    this.dirty = true;
    this.attempts = 0;
    this.rebases = 0;
    if (!this.firstDirty) this.firstDirty = Date.now();
    if (this.view.status !== 'conflict') {
      this.view.status = this.request ? 'saving' : 'pending';
      this.view.error = '';
      this.schedule();
    }
    this.persist();
    this.emit();
  }
  private schedule(delay?: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        void this.flush();
      },
      delay ?? Math.max(0, Math.min(800, 4000 - (Date.now() - (this.firstDirty || Date.now())))),
    );
  }
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (!this.live || this.view.status === 'conflict') return false;
    if (this.request) {
      const ok = await this.request;
      return ok && this.hasChanges() ? this.flush() : ok;
    }
    if (!this.hasChanges()) return true;
    this.pending ??= {
      expectedUserId: this.user,
      baseRevision: this.revision,
      mutationId: crypto.randomUUID(),
      state: this.view.state,
    };
    const mutation = this.pending;
    this.view.status = 'saving';
    this.view.error = '';
    this.persist();
    this.emit();
    const controller = new AbortController();
    this.controller = controller;
    let rebased = false;
    const operation = async () => {
      try {
        const response = validateResume(
          await cloudRequest<ResumeResponse<StoredResume>>('/resume', {
            method: 'PUT',
            body: JSON.stringify(mutation),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          }),
        );
        if (!this.live) return false;
        if (response.user.id !== this.user) throw new CloudError(401, '', '账号已切换');
        if (response.resume.revision < mutation.baseRevision + 1) throw new Error('保存返回了无效版本，请重试');
        if (response.resume.revision > mutation.baseRevision + 1) {
          // Replaying a committed receipt returns today's state, which may include other-device edits.
          this.baseState = this.format.normalize(mutation.state);
          if (this.reconcile(response.resume)) {
            rebased = true;
            return true;
          }
          throw new CloudError(409, '', '同一篇定稿存在不同修改');
        }
        this.revision = response.resume.revision;
        this.baseState = this.format.normalize(response.resume.state);
        this.pending = null;
        this.dirty = !this.format.same(this.view.state, this.baseState);
        this.firstDirty = this.dirty ? Date.now() : 0;
        this.attempts = 0;
        this.view.updatedAt = response.resume.updatedAt;
        this.view.status = this.dirty ? 'pending' : 'saved';
        this.persist();
        this.emit();
        if (this.dirty) this.schedule();
        return true;
      } catch (error) {
        if (!this.live || controller.signal.aborted) return false;
        if (error instanceof CloudError && error.status === 401) {
          this.dispose(true);
          this.unauthorized();
          return false;
        }
        const conflict = error instanceof CloudError && error.status === 409;
        if (conflict && this.format.merge && this.baseState && this.rebases++ < 2) {
          try {
            const latest = validateResume(
              await cloudRequest<ResumeResponse<StoredResume>>('/resume', {
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
              }),
            );
            if (!this.live) return false;
            if (latest.user.id !== this.user) throw new CloudError(401, '', '账号已切换');
            if (this.reconcile(latest.resume)) {
              rebased = true;
              return true;
            }
          } catch (cause) {
            if (!this.live || controller.signal.aborted) return false;
            if (cause instanceof CloudError && cause.status === 401) {
              this.dispose(true);
              this.unauthorized();
              return false;
            }
          }
        }
        this.view.status = conflict ? 'conflict' : 'error';
        this.view.error = conflict
          ? '云端与本机存在不同修改，无法自动合并。本机草稿已保留，可备份后选择版本。'
          : `尚未保存到云端：${error instanceof Error ? error.message : '连接失败'}。可以重试或下载备份。`;
        this.emit();
        if (!conflict && ++this.attempts <= 3) this.schedule(1500 * 2 ** (this.attempts - 1));
        return false;
      } finally {
        this.controller = null;
      }
    };
    this.request = operation();
    const result = await this.request;
    this.request = null;
    if (rebased && this.hasChanges()) return this.flush();
    return result;
  }
  private reconcile(
    remote: ResumeResponse<StoredResume>['resume'],
    preferLocal = false,
    preferRemote = false,
  ): boolean {
    if (!this.baseState || !this.format.merge) return false;
    const theirs = this.format.normalize(remote.state);
    const state = preferRemote
      ? this.format.merge(this.baseState, theirs, this.view.state, true)
      : this.format.merge(this.baseState, this.view.state, theirs, preferLocal);
    if (!state) return false;
    this.revision = remote.revision;
    this.baseState = this.format.normalize(remote.state);
    this.pending = null;
    this.view.state = state;
    this.dirty = !this.format.same(state, this.baseState);
    this.view.status = this.dirty ? 'pending' : 'saved';
    this.view.updatedAt = remote.updatedAt;
    this.view.error = '';
    this.persist();
    this.emit();
    return true;
  }
  async resolveConflict(preferLocal = true): Promise<boolean> {
    if (!this.live || this.resolving || this.view.status !== 'conflict') return false;
    this.resolving = true;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const latest = validateResume(
        await cloudRequest<ResumeResponse<StoredResume>>('/resume', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        }),
      );
      if (!this.live) return false;
      if (latest.user.id !== this.user) throw new CloudError(401, '', '账号已切换');
      if (!this.reconcile(latest.resume, preferLocal, !preferLocal)) {
        this.view.error = '缺少可核对的保存基线，无法安全合并。请备份后读取云端版本。';
        this.emit();
        return false;
      }
    } catch (cause) {
      if (!this.live || controller.signal.aborted) return false;
      if (cause instanceof CloudError && cause.status === 401) {
        this.dispose(true);
        this.unauthorized();
      } else {
        this.view.error = cause instanceof Error ? cause.message : '读取失败，请重试。';
        this.emit();
      }
      return false;
    } finally {
      this.controller = null;
      this.resolving = false;
    }
    return this.flush();
  }
  hasChanges() {
    return this.dirty || this.pending !== null;
  }
  dispose(discard = false) {
    this.live = false;
    clearTimeout(this.timer);
    this.controller?.abort();
    if (discard) {
      try {
        localStorage.removeItem(resumeDraftKey(this.user));
      } catch {
        /* In-memory private state is discarded regardless. */
      }
    }
  }
}
