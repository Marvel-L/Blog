/**
 * 全站布局壳：顶栏导航（含主题切换/移动端抽屉）、页脚、背景纹理与路由内容容器；提供页面级快捷键与不蒜子统计上报。
 */

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Sun,
  Moon,
  Github,
  Heart,
  X,
  Search,
  Rss,
  BookOpen,
  Archive,
  Tag,
  BarChart3,
  Users,
  Info,
  Bell,
  ChevronDown,
  Mail,
  ExternalLink,
  Image as ImageIcon,
  Minimize2,
  MessageSquareText,
  MessageCircle,
  LayoutGrid,
  Library,
  Sparkles,
  Smile,
  TrendingUp,
  CalendarDays,
  Waves,
  Church,
  CloudSun,
  FileText,
  Upload,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { preloadPage } from '@/utils/preload';
import { WaveFishDivider } from '@/components/effects/WaveFishDivider';
import { ParticleField } from '@/components/effects/ParticleField';
import {
  DEFAULT_ATMOSPHERE_EFFECTS,
  ATMOSPHERE_EFFECT_OPTIONS,
  MAX_ATMOSPHERE_EFFECTS,
  type AtmosphereEffectId,
  readStoredAtmosphereEffects,
  writeStoredAtmosphereEffects,
  toggleAtmosphereEffect,
} from '@/utils/particleEffect';
import { assetUrl } from '@/utils/siteUrl';
import { siteConfig } from '@config/site.config';
import { pingBusuanzi } from '@/services/busuanzi';

import { ProgressiveImage } from './ProgressiveImage';
import { ISSUE_SUBSCRIPTION_URL } from './IssueSubscriptionCard';
import { TbdPostsButton } from './TbdPostsButton';
import { AnkiEntryLink } from './AnkiEntryLink';
import { useReducedMotion as useSiteReducedMotion } from '@/hooks/useReducedMotion';
import { hasOpenOverlay, lockBodyScroll, unlockBodyScroll } from '@/hooks/useModalOverlay';
import { useReadingMode, ReadingModeProvider } from './ReadingModeContext';
import { LoveModeProvider, useLoveMode } from './LoveModeContext';
import { LoveSurface } from './LoveSurface';
import { routeTransition } from '@/utils/motion';
import { TypographyToggle } from './TypographyToggle';
import { useResumeTypography } from '@/hooks/useResumeTypography';
import '@/styles/resumeTypography.css';
import { PrivacyPasswordModal } from './PrivacyPasswordModal';
import { grantPrivacyAccess } from '@/utils/privacyAccess';
import { BookSky } from '@/books/BookSky';
import { useBackgroundAppearance, type BackgroundAppearance } from '@/hooks/useBackgroundAppearance';

const BackToTop = lazy(() => import('./BackToTop').then((m) => ({ default: m.BackToTop })));
const RinMascot = lazy(() => import('./mascot/RinMascot'));
const AsciiOceanField = lazy(() => import('./effects/AsciiOceanField').then((m) => ({ default: m.AsciiOceanField })));

const TEXT = {
  theme: '外观',
  themeLight: '浅色',
  themeDark: '深色',
  atmosphere: '氛围',
  atmosphereMenu: '外观与氛围',
  navPosts: '文章',
  navArchive: '归档',
  navTags: '标签',
  navStats: '统计',
  navFriends: '友链',
  navGuestbook: '留言',
  navShuoShuo: '说说',
  navAbout: '关于',
  rssFeed: 'RSS 订阅',
};

type NavIcon = typeof BookOpen;
type NavPathItem = { path: string; label: string; hint: string; icon: NavIcon; key?: string };
type NavHrefItem = { href: string; label: string; hint: string; icon: NavIcon; key?: string; sameTab?: boolean };
type NavItem = NavPathItem | NavHrefItem;
type LoveNameEffect = 'marquee' | 'rain';

const LOVE_NAME_EFFECT_STORAGE_KEY = 'd-blog-love-name-effect';

const shuoshuoNavItem: NavPathItem = {
  path: '/shuoshuo',
  label: TEXT.navShuoShuo,
  hint: '朋友圈式动态',
  icon: MessageCircle,
};

const navItems: NavPathItem[] = [
  { path: '/articles', label: TEXT.navPosts, hint: '浏览文章', icon: BookOpen },
  { path: '/book', label: 'Book', hint: '分类书架', icon: Library },
  shuoshuoNavItem,
  { path: '/archive', label: TEXT.navArchive, hint: '时间归档', icon: Archive },
  { path: '/tags', label: TEXT.navTags, hint: '主题筛选', icon: Tag },
  { path: '/stats', label: TEXT.navStats, hint: '站点数据', icon: BarChart3 },
  { path: '/trend', label: 'Trend', hint: '数据趋势与比较', icon: TrendingUp },
  { path: '/planner', label: 'Planner', hint: '月度计划与待办', icon: CalendarDays },
  { path: '/resume', label: '定稿', hint: '简历与面试主稿', icon: FileText },
  { path: '/reports', label: '报告', hint: '周报、月报与年报', icon: BarChart3 },
  { path: '/ocean', label: '沉沦之海', hint: '坠入一片静谧深海', icon: Waves },
  { path: '/confession', label: '忏悔', hint: '让过错安眠，向微光倾诉', icon: Church },
  { path: '/about', label: TEXT.navAbout, hint: '站点介绍', icon: Info },
];

const staticNavItems = ['/tags', '/stats', '/archive'].flatMap((path) => navItems.filter((item) => item.path === path));

const moreNavItems: NavItem[] = [
  ...navItems.filter((item) => ['/ocean', '/confession'].includes(item.path)),
  { key: 'friends', path: '/friends', label: TEXT.navFriends, hint: '友情链接', icon: Users },
  { key: 'guestbook', path: '/guestbook', label: TEXT.navGuestbook, hint: '留言互动', icon: MessageSquareText },
  {
    key: 'cover',
    path: '/cover',
    label: '封面生成器',
    hint: '制作文章封面',
    icon: ImageIcon,
  },
  {
    key: 'watermark',
    path: '/watermark',
    label: '水印工具',
    hint: '给图片添加文字水印',
    icon: ImageIcon,
  },
  {
    key: 'image-compress',
    path: '/image-compress',
    label: '图片压缩',
    hint: '本地压缩图片并下载',
    icon: Minimize2,
  },
  {
    key: 'image-upload',
    label: '上传图片',
    hint: '压缩上传并复制图片链接',
    icon: Upload,
    ...(import.meta.env.VITE_DEPLOY_TARGET === 'cloud'
      ? { path: '/image-upload' }
      : { href: 'https://43.138.216.53/Blog/image-upload', sameTab: true }),
  },
  { key: 'email', label: '邮件', hint: '联系作者', icon: Mail, href: siteConfig.social.email },
  {
    key: 'github',
    label: 'GitHub',
    hint: '项目仓库',
    icon: Github,
    href: siteConfig.friendsPage.repoUrl,
  },
  { key: 'rss', label: TEXT.rssFeed, hint: '订阅更新', icon: Rss, href: assetUrl('/feed.xml') },
  {
    key: 'issue-subscription',
    label: '订阅',
    hint: '接收文章提醒',
    icon: Bell,
    href: ISSUE_SUBSCRIPTION_URL,
  },
];

const desktopNavItems = navItems.filter((item) => !staticNavItems.includes(item) && !moreNavItems.includes(item));

// 移动端底部标签栏：高频入口一级直达（文章/说说/搜索/Trend），其余栏目收纳进「更多」面板。
const mobileTabItems: Array<{ key: string; path: string; label: string; icon: NavIcon }> = [
  { key: 'articles', path: '/articles', label: TEXT.navPosts, icon: BookOpen },
  { key: 'shuoshuo', path: '/shuoshuo', label: TEXT.navShuoShuo, icon: MessageCircle },
  { key: 'search', path: '/search', label: '搜索', icon: Search },
  { key: 'trend', path: '/trend', label: 'Trend', icon: TrendingUp },
];

// 「更多」面板分组：栏目 / 工具 / 订阅与联系（路径项走 SPA 导航，外链项新窗口打开）。
const mobileMorePanelGroups: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '栏目',
    items: [
      ...navItems.filter((item) => !['/articles', '/shuoshuo', '/trend'].includes(item.path)),
      ...moreNavItems.filter((item) => ['friends', 'guestbook'].includes(item.key ?? '')),
    ],
  },
  {
    label: '工具',
    items: moreNavItems.filter((item) =>
      ['cover', 'watermark', 'image-compress', 'image-upload'].includes(item.key ?? ''),
    ),
  },
  {
    label: '订阅与联系',
    items: moreNavItems.filter((item) => ['email', 'github', 'rss', 'issue-subscription'].includes(item.key ?? '')),
  },
];

const isEditableTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === 'input' || tagName === 'textarea' || tagName === 'select';
};

type Theme = 'light' | 'dark';

// 布局持续持有主题，导航栏因专注阅读或 Love 面卸载时不会丢失外观状态。
const useTheme = () => {
  const hasInitializedThemeRef = useRef(false);
  const prefersReducedMotion = useSiteReducedMotion();
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const systemQuery = window.matchMedia('(prefers-color-scheme: dark)');

    // 水合后确定实际主题：优先恢复用户保存的显式亮/暗选择；无保存值（或旧版
    // 'system'）时按系统偏好解析初始明暗，即“打开网页自动检测系统”。
    // 未初始化时解析；StrictMode 重放 effect 时仍恢复同一主题，避免默认浅色覆盖深色。
    let effectiveTheme: Theme = theme ?? 'light';
    let saved: string | null = null;
    try {
      saved = localStorage.getItem('theme');
    } catch {
      // 浏览器存储不可用时，主题持久化为可选能力。
    }

    if (theme === null) {
      if (saved === 'light' || saved === 'dark') {
        effectiveTheme = saved;
      } else {
        effectiveTheme = systemQuery.matches ? 'dark' : 'light';
      }
    }

    const applyTheme = (nextTheme: Theme) => {
      const shouldBeDark = nextTheme === 'dark';
      const isDarkApplied = root.classList.contains('dark');

      const applyChanges = () => {
        if (shouldBeDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      };

      // 仅当主题 class 实际需要变化时才播动画：水合恢复保存的主题后，setTheme
      // 触发的 effect 重跑是幂等应用（class 已正确），不应再产生可见过渡；
      // 首次恢复（hasInitializedThemeRef 尚为 false）也直接生效、跳过动画。
      // 统一只走原生 View Transitions（不支持时直接应用，无全局 CSS 过渡）。
      const themeActuallyChanges = shouldBeDark !== isDarkApplied;
      if (
        themeActuallyChanges &&
        hasInitializedThemeRef.current &&
        !prefersReducedMotion &&
        document.startViewTransition
      ) {
        try {
          document.startViewTransition(() => {
            applyChanges();
          });
        } catch {
          // 已有活动中的 View Transition（快速连点主题按钮）时按规范同步抛
          // InvalidStateError：直接应用主题，避免异常冒泡到 ErrorBoundary
          // 导致整页崩溃且主题切换不生效。
          applyChanges();
        }
      } else {
        applyChanges();
      }
    };

    if (effectiveTheme !== theme) {
      // 首次应用检测/恢复得到的主题：跳过过渡动画，直接生效。
      // hasInitializedThemeRef 保持 false 直到 applyTheme 完成，确保首次
      // 恢复不会误走 startViewTransition / theme-switching 动画分支。
      setTheme(effectiveTheme);
    }

    applyTheme(effectiveTheme);
    hasInitializedThemeRef.current = true;
  }, [prefersReducedMotion, theme]);

  const setThemePreference = (next: Theme) => {
    if (next === theme) {
      return;
    }
    setTheme(next);
    // 仅显式点击才持久化：系统检测出的默认值不落盘，保证每次打开页面都
    // 重新按系统偏好检测；用户点击一次后，该选择稳定沿用。
    try {
      localStorage.setItem('theme', next);
    } catch {
      // 浏览器存储不可用时，主题持久化为可选能力。
    }
  };

  return { theme: theme ?? 'light', setThemePreference };
};

const ThemeToggle = ({
  theme,
  setThemePreference,
  backgroundAppearance,
  onBackgroundAppearanceChange,
  atmosphereEffects,
  onAtmosphereEffectToggle,
}: {
  theme: Theme;
  setThemePreference: (theme: Theme) => void;
  backgroundAppearance: BackgroundAppearance;
  onBackgroundAppearanceChange: (appearance: BackgroundAppearance) => void;
  atmosphereEffects: readonly AtmosphereEffectId[];
  onAtmosphereEffectToggle: (effect: AtmosphereEffectId) => void;
}) => {
  const prefersReducedMotion = useSiteReducedMotion();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = 'theme-atmosphere-menu';

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (!rootRef.current?.contains(target)) {
        setIsMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  const currentThemeLabel = theme === 'light' ? TEXT.themeLight : TEXT.themeDark;
  const skySelected = backgroundAppearance === 'sky';
  const currentEffectLabel =
    atmosphereEffects
      .map((effect) => ATMOSPHERE_EFFECT_OPTIONS.find((option) => option.id === effect)?.label)
      .join(' + ') || '无特效';

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setIsMenuOpen((open) => !open)}
        className="frosted-control group relative inline-flex h-11 w-11 items-center justify-center transition-colors"
        aria-label={`${TEXT.atmosphereMenu}，当前${currentThemeLabel}${skySelected ? ' · 天空背景' : ''} · ${currentEffectLabel}`}
        aria-haspopup="dialog"
        aria-expanded={isMenuOpen}
        aria-controls={menuId}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={skySelected ? 'sky' : theme}
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
          >
            {skySelected ? <CloudSun size={18} /> : theme === 'light' ? <Sun size={18} /> : <Moon size={18} />}
          </motion.div>
        </AnimatePresence>
        <span className="pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-control border border-zinc-700 bg-black px-2 py-1 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-aria-expanded:opacity-0">
          {TEXT.atmosphereMenu}
        </span>
      </button>

      {isMenuOpen && (
        <div
          id={menuId}
          role="dialog"
          aria-label={TEXT.atmosphereMenu}
          className="frosted-panel fixed left-3 right-3 top-[calc(4rem+env(safe-area-inset-top,0px))] z-popover max-h-[calc(100dvh-5rem-env(safe-area-inset-top,0px))] overflow-y-auto overscroll-contain p-3 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-64"
        >
          <div className="space-y-3">
            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-400 dark:text-zinc-500">
                {TEXT.theme}
              </p>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={TEXT.theme}>
                {(
                  [
                    { id: 'light' as const, label: TEXT.themeLight, Icon: Sun },
                    { id: 'dark' as const, label: TEXT.themeDark, Icon: Moon },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setThemePreference(id)}
                      aria-pressed={active}
                      className="frosted-option inline-flex min-h-11 items-center justify-center gap-1.5 px-2 text-xs font-semibold transition-colors"
                    >
                      <Icon size={14} aria-hidden="true" />
                      {label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onBackgroundAppearanceChange(skySelected ? 'default' : 'sky')}
                  aria-label="天空背景"
                  aria-pressed={skySelected}
                  className="frosted-option col-span-2 inline-flex min-h-11 items-center justify-between gap-2 px-3 text-xs font-semibold transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CloudSun size={15} aria-hidden="true" />
                    天空背景
                  </span>
                  <span className="text-[10px] font-normal opacity-75" aria-hidden="true">
                    {skySelected ? '已开启' : '开启'}
                  </span>
                </button>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                开启后普通页面也使用天空，可搭配浅色或深色。
              </p>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-[10px] font-semibold text-zinc-400 dark:text-zinc-500">
                <span className="tracking-[0.18em]">{TEXT.atmosphere}</span>
                <span role="status" aria-live="polite">
                  已选 {atmosphereEffects.length}/{MAX_ATMOSPHERE_EFFECTS}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={TEXT.atmosphere}>
                {ATMOSPHERE_EFFECT_OPTIONS.map((option) => {
                  const active = atmosphereEffects.includes(option.id);
                  const disabled = !active && atmosphereEffects.length >= MAX_ATMOSPHERE_EFFECTS;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => onAtmosphereEffectToggle(option.id)}
                      aria-pressed={active}
                      disabled={disabled}
                      title={disabled ? '最多同时开启两个特效，请先关闭一个' : option.hint}
                      className="frosted-option inline-flex min-h-11 flex-col items-center justify-center px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span>{option.label}</span>
                      <span className="mt-0.5 text-[10px] font-normal opacity-75">{option.hint}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-zinc-500 dark:text-zinc-400">
                最多同时开启两个，再次点击已选特效即可关闭。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const LOVE_EFFECT_OPTIONS: Array<{ id: LoveNameEffect; label: string; hint: string }> = [
  { id: 'marquee', label: '走动', hint: '斜向流动的人名幕布' },
  { id: 'rain', label: '代码雨', hint: '按列落下的人名雨幕' },
];

const LoveEffectToggle = ({
  loveNameEffect,
  onLoveNameEffectChange,
}: {
  loveNameEffect: LoveNameEffect;
  onLoveNameEffectChange: (effect: LoveNameEffect) => void;
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = 'love-effect-menu';
  const currentEffectLabel =
    LOVE_EFFECT_OPTIONS.find((option) => option.id === loveNameEffect)?.label ?? loveNameEffect;

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (!rootRef.current?.contains(target)) {
        setIsMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setIsMenuOpen((open) => !open)}
        className="frosted-control group relative inline-flex h-11 w-11 items-center justify-center transition-colors"
        aria-label={`Love 面特效，当前${currentEffectLabel}`}
        aria-haspopup="dialog"
        aria-expanded={isMenuOpen}
        aria-controls={menuId}
      >
        <Sparkles size={18} aria-hidden="true" />
        <span className="frosted-panel pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap px-2 py-1 text-xs opacity-0 transition-opacity group-hover:opacity-100 group-aria-expanded:opacity-0">
          特效
        </span>
      </button>

      {isMenuOpen && (
        <div
          id={menuId}
          role="dialog"
          aria-label="Love 面特效"
          className="frosted-panel absolute right-0 top-full z-popover mt-2 w-64 max-w-[calc(100vw-2rem)] p-3"
        >
          <div>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] opacity-50">Love Effect</p>
            <div className="grid gap-1.5" role="group" aria-label="Love 面人名特效">
              {LOVE_EFFECT_OPTIONS.map((option) => {
                const active = loveNameEffect === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    aria-label={`${option.label}特效选项`}
                    onClick={() => {
                      onLoveNameEffectChange(option.id);
                      setIsMenuOpen(false);
                    }}
                    className={`flex min-h-11 items-center justify-between rounded-control border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                      active
                        ? 'border-sky-600/30 bg-sky-100/30 text-sky-900 dark:border-sky-200/30 dark:bg-sky-200/10 dark:text-sky-100'
                        : 'border-transparent text-slate-600 hover:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    <span>{option.label}</span>
                    <span className="text-[10px] font-normal opacity-60">{option.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// 共用菜单焦点管理；说说文字直达周记，箭头展开菜单，移动端向上展开。
const DesktopNavMenu = ({
  id,
  label,
  items,
  isOpen,
  onOpenChange,
  activePath,
  clickOnly = false,
  mobile = false,
  defaultItem,
}: {
  id: string;
  label: string;
  items: NavItem[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activePath?: string;
  clickOnly?: boolean;
  mobile?: boolean;
  defaultItem?: NavItem;
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const focusFrameRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isActive = items.some((item) => 'path' in item && item.path === activePath);

  const cancelFocusFrame = useCallback(() => {
    if (focusFrameRef.current !== null) {
      window.cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      cancelFocusFrame();
    }
  }, [cancelFocusFrame, isOpen]);
  useEffect(() => cancelFocusFrame, [cancelFocusFrame]);
  useEffect(() => {
    if (!isOpen || !clickOnly) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [clickOnly, isOpen, onOpenChange]);

  const closeMenu = (restoreFocus = false) => {
    cancelFocusFrame();
    onOpenChange(false);
    if (restoreFocus) {
      buttonRef.current?.focus();
    }
  };

  const focusItem = (index: number) => {
    setActiveIndex(index);
    cancelFocusFrame();
    focusFrameRef.current = window.requestAnimationFrame(() => {
      focusFrameRef.current = null;
      itemRefs.current[index]?.focus();
    });
  };

  const handleButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowUp') {
      event.preventDefault();
      onOpenChange(true);
      focusItem(event.key === 'ArrowUp' ? items.length - 1 : 0);
    }
  };

  const handleItemKeyDown = (event: React.KeyboardEvent<HTMLElement>, index: number) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      focusItem(nextIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'Tab') {
      closeMenu();
    }
  };

  const directLinkContent = (
    <>
      {mobile && <MessageCircle size={19} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />}
      <span>{label}</span>
      <span
        aria-hidden="true"
        className={`absolute ${mobile ? 'top-0 h-0.5 w-8' : 'bottom-[2px] left-2 right-0 h-[2px]'} bg-zinc-900 dark:bg-zinc-100 transition-opacity ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-70'}`}
      />
    </>
  );
  const directLinkProps = {
    className: `group relative ${mobile ? 'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[10px]' : 'inline-flex h-10 items-center pl-2 pr-1 text-sm'} font-semibold tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-zinc-500 ${
      isActive ? 'text-ink dark:text-white' : 'text-zinc-700 hover:text-ink dark:text-zinc-300 dark:hover:text-white'
    }`,
    'aria-current':
      defaultItem && 'path' in defaultItem && defaultItem.path === activePath ? ('page' as const) : undefined,
    onClick: () => closeMenu(),
  };
  return (
    <div
      ref={containerRef}
      className={`nav-more-menu relative ${mobile ? 'flex min-w-0' : defaultItem ? 'inline-flex items-center' : ''}`}
      onMouseEnter={clickOnly ? undefined : () => onOpenChange(true)}
      onMouseLeave={clickOnly ? undefined : () => closeMenu()}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          closeMenu();
        }
      }}
    >
      {defaultItem &&
        ('path' in defaultItem ? (
          <Link {...directLinkProps} to={defaultItem.path} onMouseEnter={() => preloadPage(defaultItem.path)}>
            {directLinkContent}
          </Link>
        ) : (
          <a {...directLinkProps} href={defaultItem.href}>
            {directLinkContent}
          </a>
        ))}
      <button
        ref={buttonRef}
        id={`${id}-button`}
        type="button"
        className={`${
          defaultItem
            ? `relative inline-flex ${mobile ? 'w-6 shrink-0' : 'h-10 w-5'} items-center justify-center`
            : mobile
              ? 'relative flex w-full min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold'
              : 'group relative inline-flex h-10 items-center gap-1 px-2 py-1 text-sm font-semibold tracking-wide'
        } transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 ${
          isActive
            ? 'text-ink dark:text-white'
            : 'text-zinc-700 hover:text-ink dark:text-zinc-300 dark:hover:text-white'
        }`}
        aria-label={`展开${mobile ? '移动端' : ''}${label}菜单`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => onOpenChange(!isOpen)}
        onKeyDown={handleButtonKeyDown}
      >
        {mobile && !defaultItem && <MessageCircle size={19} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />}
        <span className="inline-flex items-center gap-1">
          {!defaultItem && label}
          <ChevronDown
            size={mobile ? 10 : 14}
            className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
        {isActive && !defaultItem && (
          <span
            aria-hidden="true"
            className={
              mobile
                ? 'absolute top-0 h-0.5 w-8 bg-zinc-900 dark:bg-zinc-100'
                : 'absolute bottom-[2px] left-2 right-2 h-[2px] bg-zinc-900 dark:bg-zinc-100'
            }
          />
        )}
      </button>
      <div
        id={id}
        role="menu"
        aria-labelledby={`${id}-button`}
        aria-hidden={!isOpen}
        data-open={isOpen}
        className={`nav-more-menu-panel absolute z-popover w-64 max-w-[calc(100vw-2rem)] p-1.5 ${
          clickOnly
            ? 'rounded-xl border border-[#dce3d9] bg-[#fffefa] shadow-lg dark:border-[#3a483f] dark:bg-[#202923]'
            : 'frosted-panel'
        } ${mobile ? 'bottom-full left-0 mb-2' : 'right-0 top-full'}`}
      >
        {items.map((item, index) => {
          const Icon = item.icon;
          const isCurrent = 'path' in item && item.path === activePath;
          const content = (
            <>
              <Icon size={15} aria-hidden="true" className="shrink-0" />
              <span className="shrink-0 whitespace-nowrap">{item.label}</span>
              <span className="min-w-0 flex-1 truncate text-right text-[10px] font-normal text-zinc-400">
                {item.hint}
              </span>
            </>
          );
          const itemProps = {
            ref: (element: HTMLElement | null) => {
              itemRefs.current[index] = element;
            },
            role: 'menuitem' as const,
            tabIndex: isOpen && index === activeIndex ? 0 : -1,
            'aria-current': isCurrent ? ('page' as const) : undefined,
            onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => handleItemKeyDown(event, index),
            onClick: () => closeMenu(),
            className: `flex min-h-11 min-w-0 items-center gap-2 rounded-control px-2.5 py-2 text-xs font-semibold transition-colors ${
              isCurrent
                ? 'bg-zinc-100 text-ink dark:bg-zinc-900 dark:text-white'
                : 'text-zinc-700 hover:bg-zinc-100 hover:text-ink dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-white'
            }`,
          };
          if ('path' in item) {
            return (
              <Link
                key={item.key ?? item.path}
                {...itemProps}
                to={item.path}
                onMouseEnter={() => preloadPage(item.path)}
              >
                {content}
              </Link>
            );
          }
          return (
            <a
              key={item.key ?? item.href}
              {...itemProps}
              href={item.href}
              target={item.sameTab ? undefined : '_blank'}
              rel={item.sameTab ? undefined : 'noopener noreferrer'}
            >
              {content}
              <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
            </a>
          );
        })}
      </div>
    </div>
  );
};

type MobileNavPhase = 'closed' | 'opening' | 'open' | 'closing';

const MOBILE_NAV_ANIMATION_DURATION_MS = 340;

const Navbar = ({
  onSearchNavigate,
  resumeTypography,
  onToggleTypography,
  theme,
  setThemePreference,
  backgroundAppearance,
  onBackgroundAppearanceChange,
  atmosphereEffects,
  onAtmosphereEffectToggle,
  isLoveMode,
  onToggleLoveMode,
  loveTasksOpen,
  onToggleLoveTasks,
  loveNameEffect,
  onLoveNameEffectChange,
}: {
  onSearchNavigate: () => void;
  resumeTypography: boolean;
  onToggleTypography: () => void;
  theme: Theme;
  setThemePreference: (theme: Theme) => void;
  backgroundAppearance: BackgroundAppearance;
  onBackgroundAppearanceChange: (appearance: BackgroundAppearance) => void;
  atmosphereEffects: readonly AtmosphereEffectId[];
  onAtmosphereEffectToggle: (effect: AtmosphereEffectId) => void;
  isLoveMode: boolean;
  onToggleLoveMode: () => void;
  loveTasksOpen: boolean;
  onToggleLoveTasks: () => void;
  loveNameEffect: LoveNameEffect;
  onLoveNameEffectChange: (effect: LoveNameEffect) => void;
}) => {
  const [mobileNavPhase, setMobileNavPhase] = useState<MobileNavPhase>('closed');
  const [isMobileNavMounted, setIsMobileNavMounted] = useState(false);
  const [openDesktopMenu, setOpenDesktopMenu] = useState<'static' | 'more' | 'shuoshuo' | 'mobile-shuoshuo' | null>(
    null,
  );
  const location = useLocation();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  const animationFrameRef = useRef<number | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const afterCloseActionRef = useRef<(() => void) | null>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const mobileNavMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const mobileNavPanelRef = useRef<HTMLElement | null>(null);
  const touchStartYRef = useRef<number>(0);
  const touchCurrentYRef = useRef<number>(0);
  const touchStartXRef = useRef<number>(0);
  const touchCurrentXRef = useRef<number>(0);
  const touchStartTimeRef = useRef<number>(0);
  const mobileNavScrollRef = useRef<HTMLElement | null>(null);
  const canStartSwipeRef = useRef(false);
  const isSwipingRef = useRef(false);
  const mobileNavDuration = shouldReduceMotion ? 1 : MOBILE_NAV_ANIMATION_DURATION_MS;
  const isMobileNavOpen = mobileNavPhase === 'open' || mobileNavPhase === 'opening';
  const isMobileNavAnimating = mobileNavPhase === 'opening' || mobileNavPhase === 'closing';
  const isNavItemActive = (path: string) =>
    location.pathname === path ||
    (path === '/articles' && location.pathname.startsWith('/post/')) ||
    (path === '/book' && location.pathname.startsWith('/book/'));
  const shuoshuoMenuItems: NavItem[] = [
    shuoshuoNavItem,
    {
      ...(import.meta.env.VITE_DEPLOY_TARGET === 'cloud'
        ? { path: '/weekly-journal' }
        : { href: 'https://43.138.216.53/Blog/weekly-journal', sameTab: true }),
      label: '周记',
      hint: '每天记录与一周回顾',
      icon: CalendarDays,
    },
  ];
  const shuoshuoActivePath = location.pathname.startsWith('/shuoshuo/') ? '/shuoshuo' : location.pathname;

  const clearAnimationFrame = useCallback(() => {
    if (animationFrameRef.current === null) {
      return;
    }

    window.cancelAnimationFrame(animationFrameRef.current);
    animationFrameRef.current = null;
  }, []);

  const clearTransitionTimer = useCallback(() => {
    if (transitionTimerRef.current === null) {
      return;
    }

    window.clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = null;
  }, []);

  const finalizeClose = useCallback(() => {
    clearAnimationFrame();
    clearTransitionTimer();
    setIsMobileNavMounted(false);
    setMobileNavPhase('closed');
    setOpenDesktopMenu(null);

    const afterCloseAction = afterCloseActionRef.current;
    afterCloseActionRef.current = null;

    if (!afterCloseAction) {
      // 等触发按钮离开禁用动画状态后再恢复焦点。
      window.requestAnimationFrame(() => {
        const focusTarget = previousActiveElementRef.current ?? mobileNavMenuButtonRef.current;
        focusTarget?.focus();
        previousActiveElementRef.current = null;
      });
    }

    afterCloseAction?.();
  }, [clearAnimationFrame, clearTransitionTimer]);

  const requestCloseMobileNav = useCallback(
    (afterClose?: () => void) => {
      // 动画进行中（opening/closing）的重复关闭请求直接忽略：此时若把
      // afterCloseActionRef 覆盖为 null，会静默丢弃已挂起的导航/搜索动作
      // （用户点击导航项后菜单进入 340ms closing 动画，期间按 Escape 或点
      // 遮罩会再次走到这里，动作被清空，菜单关闭但页面不跳转）。
      if (mobileNavPhase === 'opening' || mobileNavPhase === 'closing') {
        return;
      }

      afterCloseActionRef.current = afterClose ?? null;

      if (!isMobileNavMounted && mobileNavPhase === 'closed') {
        const immediateAction = afterCloseActionRef.current;
        afterCloseActionRef.current = null;
        immediateAction?.();
        return;
      }

      clearAnimationFrame();
      clearTransitionTimer();

      if (mobileNavDuration <= 1) {
        finalizeClose();
        return;
      }

      setMobileNavPhase('closing');
      transitionTimerRef.current = window.setTimeout(() => {
        transitionTimerRef.current = null;
        finalizeClose();
      }, mobileNavDuration);
    },
    [clearAnimationFrame, clearTransitionTimer, finalizeClose, isMobileNavMounted, mobileNavDuration, mobileNavPhase],
  );

  const openMobileNav = useCallback(() => {
    if (isMobileNavMounted || mobileNavPhase === 'opening' || mobileNavPhase === 'open') {
      return;
    }

    afterCloseActionRef.current = null;
    setOpenDesktopMenu(null);
    previousActiveElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearAnimationFrame();
    clearTransitionTimer();
    setIsMobileNavMounted(true);
    setMobileNavPhase('closed');

    const beginOpening = () => {
      animationFrameRef.current = null;

      if (mobileNavDuration <= 1) {
        setMobileNavPhase('open');
        return;
      }

      setMobileNavPhase('opening');
      transitionTimerRef.current = window.setTimeout(() => {
        transitionTimerRef.current = null;
        setMobileNavPhase('open');
      }, mobileNavDuration);
    };

    animationFrameRef.current = window.requestAnimationFrame(() => {
      animationFrameRef.current = window.requestAnimationFrame(beginOpening);
    });
  }, [clearAnimationFrame, clearTransitionTimer, isMobileNavMounted, mobileNavDuration, mobileNavPhase]);

  const handleToggleMobileNav = useCallback(() => {
    if (isMobileNavAnimating) {
      return;
    }

    if (isMobileNavOpen) {
      requestCloseMobileNav();
      return;
    }

    openMobileNav();
  }, [isMobileNavAnimating, isMobileNavOpen, openMobileNav, requestCloseMobileNav]);

  const handleMobileNavItemSelect = useCallback(
    (path: string) => {
      if (isMobileNavAnimating) {
        return;
      }

      if (location.pathname === path) {
        requestCloseMobileNav();
        return;
      }

      requestCloseMobileNav(() => navigate(path));
    },
    [isMobileNavAnimating, location.pathname, navigate, requestCloseMobileNav],
  );

  // 滑动关闭手势处理
  // iOS 上 React 合成的 touchmove 监听是 passive 的，无法 preventDefault：
  // 手势进行中如果不阻止原生滚动，菜单内的滚动容器会同时橡皮筋回弹/滚动，
  // 与面板的 transform 位移叠加，造成“双拖”卡顿。因此在确认进入拖拽后，
  // 临时挂一个非 passive 的原生 touchmove 监听来吞掉事件，拖拽结束即移除。
  const nativeSwipeCaptureRef = useRef<{ element: HTMLElement; handler: (event: TouchEvent) => void } | null>(null);

  const engageNativeSwipeCapture = useCallback((panel: HTMLElement) => {
    if (nativeSwipeCaptureRef.current?.element === panel) {
      return;
    }
    const detachPrevious = nativeSwipeCaptureRef.current;
    if (detachPrevious) {
      detachPrevious.element.removeEventListener('touchmove', detachPrevious.handler);
      nativeSwipeCaptureRef.current = null;
    }
    const handler = (event: TouchEvent) => event.preventDefault();
    panel.addEventListener('touchmove', handler, { passive: false });
    nativeSwipeCaptureRef.current = { element: panel, handler };
  }, []);

  const detachNativeSwipeCapture = useCallback(() => {
    const current = nativeSwipeCaptureRef.current;
    if (current) {
      current.element.removeEventListener('touchmove', current.handler);
      nativeSwipeCaptureRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isLoveMode || !isMobileNavMounted) {
      return;
    }

    clearAnimationFrame();
    clearTransitionTimer();
    detachNativeSwipeCapture();
    afterCloseActionRef.current = null;
    previousActiveElementRef.current = null;
    setIsMobileNavMounted(false);
    setMobileNavPhase('closed');
    setOpenDesktopMenu(null);
  }, [clearAnimationFrame, clearTransitionTimer, detachNativeSwipeCapture, isLoveMode, isMobileNavMounted]);

  const resetMobileNavDragStyles = useCallback(() => {
    const panel = mobileNavPanelRef.current;
    const backdrop = panel?.parentElement?.querySelector('.mobile-nav-backdrop') as HTMLElement | null;

    if (panel) {
      panel.dataset.swiping = 'false';
      panel.style.transform = '';
    }

    if (backdrop) {
      backdrop.style.opacity = '';
    }
    detachNativeSwipeCapture();
  }, [detachNativeSwipeCapture]);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (mobileNavPhase !== 'open') {
        return;
      }

      const touch = e.touches[0];
      touchStartYRef.current = touch.clientY;
      touchCurrentYRef.current = touch.clientY;
      touchStartXRef.current = touch.clientX;
      touchCurrentXRef.current = touch.clientX;
      touchStartTimeRef.current = Date.now();
      mobileNavScrollRef.current = mobileNavPanelRef.current?.querySelector<HTMLElement>('.mobile-nav-scroll') ?? null;
      canStartSwipeRef.current = Boolean(mobileNavScrollRef.current && mobileNavScrollRef.current.scrollTop <= 1);
      isSwipingRef.current = false;
    },
    [mobileNavPhase],
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (mobileNavPhase !== 'open') {
        return;
      }

      const touch = e.touches[0];
      const currentY = touch.clientY;
      const currentX = touch.clientX;
      const deltaY = currentY - touchStartYRef.current;
      const deltaX = currentX - touchStartXRef.current;
      touchCurrentYRef.current = currentY;
      touchCurrentXRef.current = currentX;

      // 仅当从可滚动菜单顶部开始、以向下为主的手势才触发拖拽。
      const isAtScrollTop = Boolean(mobileNavScrollRef.current && mobileNavScrollRef.current.scrollTop <= 1);
      if (deltaY <= 0 || deltaY <= Math.abs(deltaX) || !canStartSwipeRef.current || !isAtScrollTop) {
        return;
      }

      isSwipingRef.current = true;
      const panel = mobileNavPanelRef.current;
      if (panel) {
        // 阻止原生滚动继续，避免面板位移与内部滚动叠加抖动。
        engageNativeSwipeCapture(panel);
        panel.dataset.swiping = 'true';
        panel.style.transform = `translate3d(0, ${deltaY}px, 0)`;
        // 按位移比例调暗背景遮罩
        const backdrop = panel.parentElement?.querySelector('.mobile-nav-backdrop') as HTMLElement | null;
        if (backdrop) {
          const panelHeight = panel.offsetHeight || 1;
          const progress = Math.min(deltaY / panelHeight, 1);
          backdrop.style.opacity = String(1 - progress * 0.6);
        }
      }
    },
    [engageNativeSwipeCapture, mobileNavPhase],
  );

  const handleTouchEnd = useCallback(() => {
    if (mobileNavPhase !== 'open') {
      resetMobileNavDragStyles();
      return;
    }

    const deltaY = touchCurrentYRef.current - touchStartYRef.current;
    const deltaX = touchCurrentXRef.current - touchStartXRef.current;
    const isAtScrollTop = Boolean(mobileNavScrollRef.current && mobileNavScrollRef.current.scrollTop <= 1);

    resetMobileNavDragStyles();

    // 手势关闭：距离足够（>80px）直接关闭；距离不足但快速甩动（>40px 且速度 >0.11px/ms）也视为有意关闭。
    const elapsed = touchStartTimeRef.current > 0 ? Date.now() - touchStartTimeRef.current : 0;
    const velocity = elapsed > 0 ? deltaY / elapsed : 0;
    const shouldDismiss =
      isSwipingRef.current &&
      isAtScrollTop &&
      deltaY > Math.abs(deltaX) &&
      (deltaY > 80 || (deltaY > 40 && velocity > 0.11));

    if (shouldDismiss) {
      requestCloseMobileNav();
    }

    isSwipingRef.current = false;
  }, [mobileNavPhase, requestCloseMobileNav, resetMobileNavDragStyles]);

  useEffect(() => {
    if (!isMobileNavMounted) {
      return;
    }

    const htmlOverflow = document.documentElement.style.overflow;
    const htmlOverscrollBehavior = document.documentElement.style.overscrollBehavior;

    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    // body 滚动锁走共享计数锁：与弹层（搜索/分享等）叠加时按打开顺序计数、
    // 关闭时逐个释放，避免“菜单先关、弹层后关”或同时关闭时恢复互相覆盖，
    // 导致页面永久锁滚或弹层未关就恢复滚动。
    lockBodyScroll();

    return () => {
      document.documentElement.style.overflow = htmlOverflow;
      document.documentElement.style.overscrollBehavior = htmlOverscrollBehavior;
      unlockBodyScroll();
    };
  }, [isMobileNavMounted]);

  useEffect(() => {
    if (!isMobileNavMounted) {
      return;
    }

    const focusableSelector = [
      'a[href]',
      'button:not([disabled])',
      'textarea:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');

    const focusPanel = window.setTimeout(() => {
      const panel = mobileNavPanelRef.current;
      const firstFocusable = panel?.querySelector<HTMLElement>(focusableSelector);
      (firstFocusable ?? panel)?.focus();
    }, mobileNavDuration);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestCloseMobileNav();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const panel = mobileNavPanelRef.current;
      if (!panel) {
        return;
      }

      const focusableElements = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.offsetParent !== null || element === document.activeElement,
      );
      if (focusableElements.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      // 焦点在面板外（如遮罩上方导航栏的搜索/汉堡按钮，或打开瞬间焦点尚未移入）
      // 时，Tab / Shift+Tab 一律收进面板：aria-modal 对话框要求背景内容不可达，
      // 否则焦点会一路逃逸到弹层背后的页面内容。
      if (!panel.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? lastElement : firstElement).focus();
        return;
      }

      if (event.shiftKey && activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
        return;
      }

      if (!event.shiftKey && activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusPanel);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileNavMounted, mobileNavDuration, requestCloseMobileNav]);

  const locationKey = `${location.pathname}${location.search}`;
  const previousLocationKeyRef = useRef(locationKey);

  useEffect(() => {
    if (previousLocationKeyRef.current === locationKey) {
      return;
    }

    previousLocationKeyRef.current = locationKey;
    setOpenDesktopMenu(null);

    if (!isMobileNavMounted) {
      return;
    }

    clearAnimationFrame();
    clearTransitionTimer();
    resetMobileNavDragStyles();
    afterCloseActionRef.current = null;
    previousActiveElementRef.current = null;
    setIsMobileNavMounted(false);
    setMobileNavPhase('closed');
  }, [clearAnimationFrame, clearTransitionTimer, isMobileNavMounted, locationKey, resetMobileNavDragStyles]);

  useEffect(
    () => () => {
      clearAnimationFrame();
      clearTransitionTimer();
      detachNativeSwipeCapture();
    },
    [clearAnimationFrame, clearTransitionTimer, detachNativeSwipeCapture],
  );

  const mobileNavStyle = {
    '--mobile-nav-duration': `${mobileNavDuration}ms`,
  } as React.CSSProperties;
  const mobileNavPanelStyle = {
    ...mobileNavStyle,
    // safe-area 内边距直接作用于面板本身；不再额外放置底部占位元素，
    // 避免在 iPhone 上重复累加两次 inset 造成大面积空白。
    paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    paddingLeft: 'env(safe-area-inset-left, 0px)',
    paddingRight: 'env(safe-area-inset-right, 0px)',
  } as React.CSSProperties;

  return (
    <>
      <nav
        className={`site-navbar fixed left-0 right-0 top-0 ${isMobileNavMounted ? 'z-nav-panel' : 'z-nav'} border-b ${
          isLoveMode
            ? 'love-sky-nav border-transparent backdrop-blur-xl'
            : 'border-zinc-200/80 bg-paper/95 dark:border-zinc-800 dark:bg-void/95 lg:border-transparent lg:bg-paper lg:dark:border-transparent lg:dark:bg-void'
        }`}
      >
        {/* 顶部导航：内联 paddingTop 承接刘海/灵动岛的 safe-area-inset-top
            （viewport-fit=cover 下固定顶部元素会贴进屏幕缺口），高度由 min-h 兜底，
            内容在可用区域内保持垂直居中。 */}
        <motion.div
          initial={false}
          className="mx-auto flex min-h-14 max-w-7xl items-center justify-between px-3 sm:min-h-16 sm:px-6 md:min-h-16"
          style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
        >
          <div className="flex min-w-0 shrink items-center">
            <Link to="/" className="group z-50 flex min-w-0 shrink-0 items-center gap-2 sm:gap-3">
              {siteConfig.logoSmall.trim() ? (
                <ProgressiveImage
                  src={assetUrl(siteConfig.logoSmall)}
                  alt={`${siteConfig.title} 站点标志`}
                  fetchPriority="auto"
                  width={96}
                  height={96}
                  wrapperClassName="h-8 w-8 bg-white sm:h-9 sm:w-9"
                  className="h-8 w-8 object-cover sm:h-9 sm:w-9"
                />
              ) : null}
              <span
                className={`max-w-[calc(100vw-9.5rem)] truncate font-serif text-lg font-bold tracking-tight sm:max-w-none sm:text-2xl ${
                  isLoveMode ? 'text-white' : 'text-ink dark:text-white'
                }`}
              >
                {siteConfig.title}
              </span>
            </Link>

            {/* Anki 入口：紧贴 Love 心形按钮左侧；Love 面接管时与原导航一同移出可访问树 */}
            {!isLoveMode && <AnkiEntryLink />}

            <button
              type="button"
              onClick={onToggleLoveMode}
              aria-pressed={isLoveMode}
              aria-label={isLoveMode ? '退出 Love 面' : '进入 Love 面'}
              className={`group relative z-50 ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-[opacity,background-color,border-color,color,transform] duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/80 active:scale-[0.97] sm:h-10 sm:w-10 ${
                isLoveMode
                  ? 'border-rose-100/42 bg-white/16 text-rose-50 opacity-100'
                  : 'border-rose-200/45 bg-rose-100/10 text-rose-300/70 opacity-35 hover:border-rose-300/80 hover:bg-rose-100/35 hover:text-rose-500 hover:opacity-100 dark:border-rose-500/20 dark:bg-rose-500/5 dark:text-rose-300/55 dark:hover:border-rose-400/45 dark:hover:bg-rose-500/10 dark:hover:text-rose-200'
              }`}
            >
              <Heart size={16} aria-hidden="true" className={isLoveMode ? 'fill-current' : ''} />
              <span
                className={`pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-control border px-2 py-1 text-xs opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${
                  isLoveMode
                    ? 'border-white/24 bg-[rgba(96,34,62,0.88)] text-rose-50'
                    : 'border-rose-300/70 bg-white/95 text-rose-500 dark:border-rose-500/40 dark:bg-zinc-950/95 dark:text-rose-200'
                }`}
              >
                {isLoveMode ? 'Love 面' : 'Love'}
              </span>
            </button>
            {isLoveMode && (
              <button
                type="button"
                onClick={onToggleLoveTasks}
                aria-pressed={loveTasksOpen}
                className={`group relative ml-3 inline-flex h-10 shrink-0 items-center px-2 py-1 text-sm font-semibold tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-100 sm:ml-5 ${
                  loveTasksOpen ? 'text-white' : 'text-rose-100 hover:text-white'
                }`}
              >
                必做
                <span
                  aria-hidden="true"
                  className={`absolute bottom-[2px] left-2 right-2 h-[2px] bg-rose-100 transition-[transform,opacity] duration-200 ${
                    loveTasksOpen
                      ? 'scale-x-100 opacity-100'
                      : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-70'
                  }`}
                />
              </button>
            )}
          </div>

          <div className="hidden min-w-0 shrink items-center gap-4 lg:flex">
            {isLoveMode ? (
              <div className="flex shrink-0 items-center gap-2">
                <LoveEffectToggle loveNameEffect={loveNameEffect} onLoveNameEffectChange={onLoveNameEffectChange} />
              </div>
            ) : (
              <>
                <div className="flex min-w-0 shrink gap-2">
                  {desktopNavItems.map((item) => {
                    const isActive = isNavItemActive(item.path);

                    if (item.path === '/shuoshuo')
                      return (
                        <DesktopNavMenu
                          key={item.path}
                          id="desktop-shuoshuo-menu"
                          label="说说"
                          items={shuoshuoMenuItems}
                          defaultItem={shuoshuoMenuItems[1]}
                          clickOnly
                          isOpen={openDesktopMenu === 'shuoshuo'}
                          onOpenChange={(open) => setOpenDesktopMenu(open ? 'shuoshuo' : null)}
                          activePath={shuoshuoActivePath}
                        />
                      );

                    return (
                      <React.Fragment key={item.path}>
                        {item.path === '/trend' && (
                          <DesktopNavMenu
                            id="desktop-static-menu"
                            label="Static"
                            items={staticNavItems}
                            isOpen={openDesktopMenu === 'static'}
                            onOpenChange={(open) => setOpenDesktopMenu(open ? 'static' : null)}
                            activePath={location.pathname}
                          />
                        )}
                        <Link
                          to={
                            ['/resume', '/reports'].includes(item.path) &&
                            import.meta.env.VITE_DEPLOY_TARGET !== 'cloud'
                              ? `https://43.138.216.53/Blog${item.path}`
                              : item.path
                          }
                          onMouseEnter={() => preloadPage(item.path)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`group relative inline-flex h-10 items-center px-2 py-1 text-sm font-semibold tracking-wide transition-colors ${
                            isActive
                              ? 'text-ink dark:text-white'
                              : 'text-zinc-700 hover:text-ink dark:text-zinc-300 dark:hover:text-white'
                          }`}
                        >
                          <span className="relative z-10">{item.label}</span>
                          <span
                            aria-hidden="true"
                            className={`absolute bottom-[2px] left-2 right-2 h-[2px] origin-center rounded-none bg-zinc-900 dark:bg-zinc-100 transition-[transform,opacity] duration-[250ms] ${
                              isActive
                                ? 'scale-x-100 opacity-100'
                                : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-70'
                            }`}
                          />
                        </Link>
                      </React.Fragment>
                    );
                  })}
                  <DesktopNavMenu
                    id="desktop-more-menu"
                    label="更多"
                    items={moreNavItems}
                    isOpen={openDesktopMenu === 'more'}
                    onOpenChange={(open) => setOpenDesktopMenu(open ? 'more' : null)}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-2 border-l border-zinc-300 pl-4 dark:border-zinc-700">
                  <button
                    onClick={onSearchNavigate}
                    className="frosted-control group relative inline-flex h-11 w-11 items-center justify-center transition-colors"
                    aria-label="打开搜索页"
                  >
                    <Search size={18} />
                  </button>
                  <ThemeToggle
                    theme={theme}
                    setThemePreference={setThemePreference}
                    backgroundAppearance={backgroundAppearance}
                    onBackgroundAppearanceChange={onBackgroundAppearanceChange}
                    atmosphereEffects={atmosphereEffects}
                    onAtmosphereEffectToggle={onAtmosphereEffectToggle}
                  />
                  <TypographyToggle enabled={resumeTypography} onToggle={onToggleTypography} />
                  <TbdPostsButton />
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 lg:hidden">
            {/* 移动端顶栏保留主题切换与待补完入口：搜索/导航入口下沉到底部标签栏 */}
            {isLoveMode ? (
              <div className="flex items-center gap-1">
                <LoveEffectToggle loveNameEffect={loveNameEffect} onLoveNameEffectChange={onLoveNameEffectChange} />
              </div>
            ) : (
              <>
                <ThemeToggle
                  theme={theme}
                  setThemePreference={setThemePreference}
                  backgroundAppearance={backgroundAppearance}
                  onBackgroundAppearanceChange={onBackgroundAppearanceChange}
                  atmosphereEffects={atmosphereEffects}
                  onAtmosphereEffectToggle={onAtmosphereEffectToggle}
                />
                <TypographyToggle enabled={resumeTypography} onToggle={onToggleTypography} />
                <TbdPostsButton />
              </>
            )}
          </div>
        </motion.div>
      </nav>

      {/* 移动端底部标签栏：lg 以下固定底部，首页/说说/搜索/Trend 一级直达，「更多」打开分组面板 */}
      {!isLoveMode && (
        <nav
          aria-label="移动端底部导航"
          className="site-tab-bar fixed inset-x-0 bottom-0 z-nav border-t border-zinc-200/80 bg-paper/95 dark:border-zinc-800 dark:bg-void/95 lg:hidden"
          style={{
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
          }}
        >
          <div className="mx-auto grid h-14 max-w-7xl grid-cols-5">
            {mobileTabItems.map((item) => {
              const isActive = isNavItemActive(item.path);
              const Icon = item.icon;

              if (item.path === '/shuoshuo')
                return (
                  <DesktopNavMenu
                    key={item.key}
                    id="mobile-shuoshuo-menu"
                    label="说说"
                    items={shuoshuoMenuItems}
                    defaultItem={shuoshuoMenuItems[1]}
                    clickOnly
                    mobile
                    isOpen={openDesktopMenu === 'mobile-shuoshuo'}
                    onOpenChange={(open) => setOpenDesktopMenu(open ? 'mobile-shuoshuo' : null)}
                    activePath={shuoshuoActivePath}
                  />
                );

              return (
                <Link
                  key={item.key}
                  to={item.path}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold tracking-wide transition-colors ${
                    isActive
                      ? 'text-ink dark:text-white'
                      : 'text-zinc-500 hover:text-ink dark:text-zinc-400 dark:hover:text-white'
                  }`}
                >
                  <Icon size={19} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
                  <span>{item.label}</span>
                  <span
                    aria-hidden="true"
                    className={`absolute top-0 h-0.5 w-8 rounded-none bg-zinc-900 transition-opacity dark:bg-zinc-100 ${
                      isActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                </Link>
              );
            })}
            <button
              ref={mobileNavMenuButtonRef}
              type="button"
              onClick={handleToggleMobileNav}
              disabled={isMobileNavAnimating}
              aria-label={isMobileNavOpen ? '关闭更多菜单' : '打开更多菜单'}
              aria-expanded={isMobileNavOpen}
              aria-controls="mobile-navigation-panel"
              className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                isMobileNavOpen
                  ? 'text-ink dark:text-white'
                  : 'text-zinc-500 hover:text-ink dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <LayoutGrid size={19} strokeWidth={isMobileNavOpen ? 2.2 : 1.8} aria-hidden="true" />
              <span>更多</span>
              <span
                aria-hidden="true"
                className={`absolute top-0 h-0.5 w-8 rounded-none bg-zinc-900 transition-opacity dark:bg-zinc-100 ${
                  isMobileNavOpen ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </button>
          </div>
        </nav>
      )}

      {!isLoveMode && isMobileNavMounted && (
        <div className="mobile-nav-root lg:hidden">
          <div
            data-testid="mobile-nav-backdrop"
            data-open={isMobileNavOpen}
            data-locked={isMobileNavAnimating}
            className="mobile-nav-backdrop fixed inset-0 z-popover bg-zinc-950/40 dark:bg-black/55"
            style={mobileNavStyle}
            onClick={() => requestCloseMobileNav()}
          />

          <motion.aside
            ref={mobileNavPanelRef}
            id="mobile-navigation-panel"
            role="dialog"
            aria-modal="true"
            aria-label="移动端导航菜单"
            aria-busy={isMobileNavAnimating}
            data-testid="mobile-nav-panel"
            data-open={isMobileNavOpen}
            data-state={mobileNavPhase}
            data-interaction-locked={isMobileNavAnimating}
            data-locked={isMobileNavAnimating}
            data-swiping="false"
            className="mobile-nav-panel !fixed inset-x-0 bottom-0 z-nav-panel overflow-hidden editorial-sheet border border-b-0 border-zinc-300 bg-paper text-ink shadow-none outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
            style={mobileNavPanelStyle}
            tabIndex={-1}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <div className="flex justify-center pb-1.5 pt-3">
              <div className="h-1 w-11 rounded-full bg-zinc-300 dark:bg-zinc-700" />
            </div>

            <div className="mobile-nav-scroll flex flex-col overflow-y-auto px-3.5 pb-4 pt-1 no-scrollbar sm:px-4">
              <div className="flex items-center justify-between border-b border-zinc-200 px-1 pb-4 dark:border-zinc-800">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-zinc-400 dark:text-zinc-500">
                    More
                  </p>
                  <h3 className="mt-1 font-serif text-xl font-bold text-ink dark:text-white">更多</h3>
                </div>
                <button
                  type="button"
                  onClick={() => requestCloseMobileNav()}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-icon text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-ink active:scale-[0.98] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
                  aria-label="关闭更多菜单"
                >
                  <X size={20} />
                </button>
              </div>

              {mobileMorePanelGroups.map((group) => (
                <div key={group.label} className="mt-4">
                  <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-400 dark:text-zinc-500">
                    {group.label}
                  </div>
                  <nav className="divide-y divide-zinc-200 dark:divide-zinc-800" aria-label={`移动端${group.label}`}>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const className =
                        'flex w-full min-w-0 items-center gap-3 rounded-control px-1 py-3 text-left text-sm font-semibold text-zinc-600 transition-colors hover:text-ink dark:text-zinc-300 dark:hover:text-white';
                      const content = (
                        <>
                          <Icon size={16} aria-hidden="true" className="shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          <span className="min-w-0 max-w-[50%] truncate text-right text-xs font-normal text-zinc-400 dark:text-zinc-500">
                            {item.hint}
                          </span>
                        </>
                      );
                      if ('path' in item) {
                        if (
                          ['/resume', '/reports'].includes(item.path) &&
                          import.meta.env.VITE_DEPLOY_TARGET !== 'cloud'
                        ) {
                          return (
                            <a
                              key={item.path}
                              href={`https://43.138.216.53/Blog${item.path}`}
                              onClick={() => requestCloseMobileNav()}
                              className={className}
                            >
                              {content}
                            </a>
                          );
                        }
                        return (
                          <button
                            key={item.key ?? item.path}
                            type="button"
                            onClick={() => handleMobileNavItemSelect(item.path)}
                            disabled={isMobileNavAnimating}
                            className={className}
                          >
                            {content}
                          </button>
                        );
                      }
                      return (
                        <a
                          key={item.key}
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => requestCloseMobileNav()}
                          className={className}
                        >
                          {content}
                          <ExternalLink size={12} aria-hidden="true" className="shrink-0" />
                        </a>
                      );
                    })}
                  </nav>
                </div>
              ))}
            </div>
          </motion.aside>
        </div>
      )}
    </>
  );
};

const Footer = ({ showPrivacyEntry, onOpenPrivacy }: { showPrivacyEntry: boolean; onOpenPrivacy: () => void }) => {
  return (
    <footer className="site-footer mt-8 hidden md:mt-12 lg:block">
      <WaveFishDivider variant="fish" className="mx-auto max-w-7xl px-3 sm:px-6" />
      <div className="mx-auto max-w-7xl px-3 pb-8 pt-2 sm:px-6 md:pb-10">
        <div className="max-w-xl">
          <Link
            to="/"
            className="font-serif text-lg font-bold tracking-tight text-ink transition-colors hover:text-zinc-600 dark:text-white dark:hover:text-zinc-300"
          >
            {siteConfig.title}
          </Link>
          <p className="mt-2 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{siteConfig.description}</p>
        </div>

        <div className="mt-7 flex flex-col gap-2 border-t border-zinc-200/70 pt-5 text-xs text-zinc-600 dark:border-zinc-800/70 dark:text-zinc-400 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <p>
              {siteConfig.footerText} · {siteConfig.author.name}
            </p>
            {showPrivacyEntry ? (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-rose-300/25 bg-transparent text-rose-400/42 transition-[border-color,color,background-color] duration-200 hover:border-rose-400/50 hover:bg-rose-50/10 hover:text-rose-500/72 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300 dark:border-rose-300/16 dark:text-rose-200/36 dark:hover:border-rose-300/34 dark:hover:bg-rose-300/8 dark:hover:text-rose-200/66"
                aria-label="打开隐藏内容密码框"
                title="隐藏内容"
              >
                <Smile size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <a
            href={siteConfig.beian.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center transition-colors hover:text-ink dark:hover:text-white"
          >
            {siteConfig.beian.text}
          </a>
        </div>
      </div>
    </footer>
  );
};

const BackgroundWithEffect = ({
  isLoveMode,
  loveNameEffect,
}: {
  isLoveMode: boolean;
  loveNameEffect: LoveNameEffect;
}) => {
  const lovePersonName = siteConfig.loveMode?.personName?.trim() || '';
  const nameRows = lovePersonName ? Array.from({ length: 9 }, (_, rowIndex) => rowIndex) : [];
  const repeatedName = lovePersonName ? Array.from({ length: 14 }, () => lovePersonName).join('   ') : '';
  const rainColumns = lovePersonName ? Array.from({ length: 12 }, (_, columnIndex) => columnIndex) : [];

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-[-1] overflow-hidden transition-[background,color] duration-700 ${
        isLoveMode ? 'love-sky-name-field' : 'bg-paper dark:bg-void'
      }`}
    >
      {isLoveMode ? (
        <>
          {lovePersonName && loveNameEffect === 'marquee' ? (
            <div
              data-testid="love-name-marquee"
              className="absolute -left-[46vw] top-[-18vh] flex h-[148vh] w-[192vw] -rotate-[22deg] flex-col justify-around overflow-hidden opacity-[0.05] sm:-left-[38vw] sm:w-[180vw] sm:-rotate-[24deg]"
            >
              {nameRows.map((rowIndex) => {
                const fromX = rowIndex % 2 === 0 ? '-18%' : '12%';
                const toX = rowIndex % 2 === 0 ? '10%' : '-14%';
                const duration = 12 + rowIndex * 0.85;
                const delay = -(rowIndex * 1.4);
                return (
                  <p
                    key={rowIndex}
                    aria-hidden="true"
                    className="love-name-text love-marquee-row whitespace-nowrap"
                    style={
                      {
                        '--love-marquee-from': fromX,
                        '--love-marquee-to': toX,
                        '--love-marquee-duration': `${duration}s`,
                        '--love-marquee-delay': `${delay}s`,
                      } as React.CSSProperties
                    }
                  >
                    {repeatedName}
                  </p>
                );
              })}
            </div>
          ) : null}
          {lovePersonName && loveNameEffect === 'rain' ? (
            <div data-testid="love-name-rain" className="absolute inset-0 overflow-hidden opacity-[0.07]">
              {rainColumns.map((columnIndex) => {
                const columnText = Array.from({ length: 12 }, () => lovePersonName).join('\n');
                const duration = 8.8 + (columnIndex % 4) * 0.95;
                const delay = -(duration * (((columnIndex * 0.17) % 0.82) + 0.08));
                const fromY = `${-132 - ((columnIndex * 11) % 44)}%`;
                const toY = `${146 + ((columnIndex * 7) % 22)}%`;
                return (
                  <pre
                    key={columnIndex}
                    aria-hidden="true"
                    className="love-name-text love-rain-column absolute top-0 whitespace-pre"
                    style={
                      {
                        left: `${(columnIndex / rainColumns.length) * 100}%`,
                        '--love-rain-from': fromY,
                        '--love-rain-to': toY,
                        '--love-rain-duration': `${duration}s`,
                        '--love-rain-delay': `${delay}s`,
                      } as React.CSSProperties
                    }
                  >
                    {columnText}
                  </pre>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
};

interface LayoutProps {
  children: React.ReactNode;
  hasViewTransition?: boolean;
}

const routeShellVariants = routeTransition;
const PARTICLE_FRONT_ROUTES = new Set(['/', '/shuoshuo', '/stats', '/about', '/accumulate']);

const LayoutShell: React.FC<LayoutProps> = ({ children, hasViewTransition }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { isReadingMode } = useReadingMode();
  const { theme, setThemePreference } = useTheme();
  const { backgroundAppearance, setBackgroundPreference } = useBackgroundAppearance();
  const { enabled: resumeTypography, toggle: toggleTypography } = useResumeTypography();
  const { isLoveMode, setLoveMode } = useLoveMode();
  const [atmosphereEffects, setAtmosphereEffects] = useState<readonly AtmosphereEffectId[]>(DEFAULT_ATMOSPHERE_EFFECTS);
  const [hasRestoredAtmosphere, setHasRestoredAtmosphere] = useState(false);
  const [loveNameEffect, setLoveNameEffect] = useState<LoveNameEffect>('marquee');
  const [loveTasksOpen, setLoveTasksOpen] = useState(false);
  const [isPrivacyDialogOpen, setIsPrivacyDialogOpen] = useState(false);
  // 搜索为独立页面（/search）：所有搜索入口（顶栏按钮、Ctrl+K、移动端抽屉快捷动作）
  // 统一跳转到搜索页。
  const goToSearch = useCallback(() => {
    navigate('/search');
  }, [navigate]);
  const handleAtmosphereEffectToggle = useCallback((effect: AtmosphereEffectId) => {
    setAtmosphereEffects((selected) => toggleAtmosphereEffect(selected, effect));
  }, []);
  const prefersReducedMotion = useSiteReducedMotion();
  const isParticleFrontRoute = PARTICLE_FRONT_ROUTES.has(location.pathname);
  const isBookSky = !isLoveMode && location.pathname.replace(/\/+$/, '') === '/book';
  const isSkyBackground = isLoveMode || isBookSky || (!isReadingMode && backgroundAppearance === 'sky');
  const routeVariants = prefersReducedMotion
    ? { initial: { opacity: 1 }, animate: { opacity: 1 } }
    : routeShellVariants;
  // View Transitions 模式下视觉过渡由浏览器原生接管，framer 侧用恒等变体
  // （无淡入淡出），避免双重动画。
  const viewTransitionRouteVariants = { initial: { opacity: 1 }, animate: { opacity: 1 } } as const;
  // 仅 query 变化时保持组件挂载，避免搜索输入导致首页动画重启。
  const routeContentKey = location.pathname;
  const visibleContent = isLoveMode ? <LoveSurface showTasks={loveTasksOpen} /> : children;
  const surfaceTransitionKey = isLoveMode ? `love:${routeContentKey}` : `default:${routeContentKey}`;
  const surfaceSwitchVariants = prefersReducedMotion
    ? {
        initial: { opacity: 1, y: 0, scale: 1 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 1, y: 0, scale: 1 },
      }
    : {
        initial: { opacity: 0, y: isLoveMode ? 20 : 10, scale: isLoveMode ? 0.985 : 1 },
        animate: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: isLoveMode ? 0.6 : 0.34, ease: 'easeOut' as const },
        },
        exit: {
          opacity: 0,
          y: isLoveMode ? -10 : 8,
          scale: isLoveMode ? 1.01 : 0.995,
          transition: { duration: isLoveMode ? 0.32 : 0.22, ease: 'easeInOut' as const },
        },
      };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // 页面快捷键只在没有任何弹层时生效，避免覆盖弹层自身的焦点与 Escape 行为。
      if (hasOpenOverlay()) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (isEditableTarget(event.target)) {
          return;
        }

        event.preventDefault();
        goToSearch();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [goToSearch]);

  useEffect(() => {
    setAtmosphereEffects(readStoredAtmosphereEffects());
    setHasRestoredAtmosphere(true);
  }, []);

  useEffect(() => {
    if (hasRestoredAtmosphere) {
      writeStoredAtmosphereEffects(atmosphereEffects);
    }
  }, [atmosphereEffects, hasRestoredAtmosphere]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOVE_NAME_EFFECT_STORAGE_KEY);
      if (saved === 'marquee' || saved === 'rain') {
        setLoveNameEffect(saved);
      }
    } catch {
      setLoveNameEffect('marquee');
    }
  }, []);

  const handleLoveNameEffectChange = useCallback((next: LoveNameEffect) => {
    setLoveNameEffect(next);
    try {
      window.localStorage.setItem(LOVE_NAME_EFFECT_STORAGE_KEY, next);
    } catch {
      // Love 面特效控制无法持久化时，仍保持当前会话状态可用。
    }
  }, []);

  const handleToggleLoveMode = useCallback(() => {
    setLoveMode(!isLoveMode);
  }, [isLoveMode, setLoveMode]);

  const handlePrivacyAccessGranted = useCallback((password: string) => {
    grantPrivacyAccess(password);
    setIsPrivacyDialogOpen(false);
  }, []);

  // 不蒜子统计：路由变化即上报当前页访问并回填计数 span（适配 SPA 客户端导航，
  // 替代官方 <script> 仅首屏执行一次、无法为新路由上报/回填的局限）。
  useEffect(() => {
    const controller = new AbortController();
    pingBusuanzi(controller.signal);
    return () => controller.abort();
  }, [location.pathname]);

  return (
    <div
      className={`site-shell relative flex min-h-screen flex-col ${isReadingMode ? 'reading-mode-shell' : ''}`}
      data-typography={resumeTypography ? 'resume' : undefined}
      data-reading-mode={isReadingMode ? 'true' : undefined}
      data-love-mode={isLoveMode ? 'true' : undefined}
      data-particle-front={isParticleFrontRoute ? 'true' : undefined}
      data-book-sky={isBookSky ? 'true' : undefined}
      data-sky-background={isSkyBackground ? 'true' : undefined}
    >
      {isSkyBackground && <BookSky />}
      {(!isSkyBackground || isLoveMode) && (
        <BackgroundWithEffect isLoveMode={isLoveMode} loveNameEffect={loveNameEffect} />
      )}
      {!isReadingMode &&
        !isLoveMode &&
        !isBookSky &&
        atmosphereEffects.map((effect) =>
          effect === 'ascii-whale' || effect === 'ascii-fish' ? (
            <Suspense key={effect} fallback={null}>
              <AsciiOceanField effect={effect} />
            </Suspense>
          ) : (
            <ParticleField key={effect} effect={effect} />
          ),
        )}
      {!isReadingMode && (
        <Navbar
          theme={theme}
          setThemePreference={setThemePreference}
          backgroundAppearance={backgroundAppearance}
          onBackgroundAppearanceChange={setBackgroundPreference}
          onSearchNavigate={goToSearch}
          resumeTypography={resumeTypography}
          onToggleTypography={toggleTypography}
          atmosphereEffects={atmosphereEffects}
          onAtmosphereEffectToggle={handleAtmosphereEffectToggle}
          isLoveMode={isLoveMode}
          onToggleLoveMode={handleToggleLoveMode}
          loveTasksOpen={loveTasksOpen}
          onToggleLoveTasks={() => setLoveTasksOpen((open) => !open)}
          loveNameEffect={loveNameEffect}
          onLoveNameEffectChange={handleLoveNameEffectChange}
        />
      )}
      {/* 非阅读模式：main 顶部内边距 = 导航栏高度 + 呼吸间距，并补偿导航栏
          因 safe-area-inset-top 增高的部分，避免内容被顶高的导航遮挡。 */}
      <main
        // 周记书写区高于字符鱼等前景特效（30），低于导航与账号浮层；路由动画本身会形成堆叠上下文。
        className={`relative min-w-0 w-full flex-grow px-3 sm:px-6 ${
          ['/weekly-journal', '/resume', '/reports'].includes(location.pathname.replace(/\/$/, '')) && !isLoveMode
            ? 'z-[31]'
            : ''
        } ${
          isReadingMode
            ? 'pt-6 sm:pt-8 md:pt-10'
            : 'pt-[calc(5rem+env(safe-area-inset-top,0px))] sm:pt-[calc(6rem+env(safe-area-inset-top,0px))] md:pt-[calc(6rem+env(safe-area-inset-top,0px))] pb-[calc(var(--tab-bar-height,0px)+0.75rem)] lg:pb-0'
        }`}
      >
        {/* 路由内容容器：统一使用 AnimatePresence + motion.div（无论是否启用
            View Transitions）。曾按 hasViewTransition 分支渲染 div / motion.div 两种
            容器，水合后 hasViewTransition 翻转会使父容器类型变化，导致整棵页面子树
            卸载重挂（页面 state 丢失、图片重新加载、effect 重跑重复上报统计）。
            现在容器类型恒定，仅按需切换：
            - hasViewTransition：挂 viewTransitionName，视觉过渡交给原生
              View Transition（AppRoutes 负责 startViewTransition 包裹）；
            - 否则：仅进入淡入（无退出动画，避免旧页淡出造成的空白间隙）。 */}
        <AnimatePresence
          mode="wait"
          initial={false}
          onExitComplete={() => window.scrollTo({ top: 0, behavior: 'auto' as ScrollBehavior })}
        >
          <motion.div
            key={routeContentKey}
            variants={hasViewTransition ? viewTransitionRouteVariants : routeVariants}
            initial="initial"
            animate="animate"
            style={hasViewTransition ? { viewTransitionName: 'route-content' } : undefined}
            className={`mx-auto min-w-0 w-full ${
              location.pathname.replace(/\/$/, '') === '/trend' && !isLoveMode
                ? 'relative z-[31] max-w-[1600px]'
                : location.pathname.replace(/\/$/, '').startsWith('/book/') && !isLoveMode
                  ? 'max-w-[1600px]'
                  : 'max-w-7xl'
            }`}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={surfaceTransitionKey}
                variants={surfaceSwitchVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className={isLoveMode ? 'min-h-[calc(100vh-8rem)]' : undefined}
              >
                {visibleContent}
              </motion.div>
            </AnimatePresence>
          </motion.div>
        </AnimatePresence>
      </main>
      {!isReadingMode && location.pathname.replace(/\/$/, '') !== '/resume' && (
        <Suspense fallback={null}>
          <BackToTop />
        </Suspense>
      )}
      {hasRestoredAtmosphere && !isReadingMode && !isLoveMode && location.pathname.replace(/\/$/, '') !== '/resume' && (
        <Suspense fallback={null}>
          <RinMascot />
        </Suspense>
      )}
      {!isReadingMode && !isLoveMode && (
        <Footer showPrivacyEntry={location.pathname === '/'} onOpenPrivacy={() => setIsPrivacyDialogOpen(true)} />
      )}
      <PrivacyPasswordModal
        isOpen={isPrivacyDialogOpen}
        onClose={() => setIsPrivacyDialogOpen(false)}
        onSuccess={handlePrivacyAccessGranted}
      />
    </div>
  );
};

export const Layout: React.FC<LayoutProps> = (props) => (
  <LoveModeProvider>
    <ReadingModeProvider>
      <LayoutShell {...props} />
    </ReadingModeProvider>
  </LoveModeProvider>
);
