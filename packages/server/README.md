# Go 后端

独立 Go module，使用标准库 `net/http` 和 pgx，提供账号密码登录、GitHub 登录与双向绑定、数据库会话、访问记录和 Trend 自动同步。

账号规则、接口、安全边界与本轮验证详见 [账号登录记录](../project-notes/features/account-login.md)。新系统账号可登录，但须绑定 GitHub 才能读写 Planner、Anki、Trend 云端数据。密码登录不依赖 GitHub 网络。

初始化现有 GitHub 身份的系统凭据：先执行编号迁移，再将仅含 username / githubId / passwordHash 的 JSON 通过 stdin 传给 `go run ./cmd/account-init`。工具只附加凭据，不覆盖已有绑定、不改业务用户 ID。`tooling/account-hash.py` 用交互方式生成随机盐散列，密码不回显；交互提示须在终端操作，输出仅作私有初始化载荷，不能提交仓库。DATABASE_URL 沿用既有安全注入方式。
前端与 Pages 构建无需引入 Go 运行时。生产 API 为不依赖 Node 的静态 Go 二进制。

## 目录

```text
cmd/server/         进程入口：serve / migrate / healthcheck
internal/config/    环境变量校验
internal/github/    固定 GitHub 端点与 PKCE 换取身份
internal/httpapi/   路由、Cookie、Origin、请求校验、限流与接口集成测试
internal/store/     PostgreSQL 持久化与事务
migrations/         编号 SQL、内嵌迁移执行器
tooling/           npm 命令适配（只用于本地与 CI 编排）
```

## 本地运行

安装 Go 1.27.3（或启用 Go 自动工具链下载）、Node 22 和 PostgreSQL 17。
根 `.env.example` 复制为 `.env` 后填写服务端变量；OAuth 本地回调为
`http://localhost:3000/api/v1/auth/github/callback`。`.env` 不提交，不使用 `VITE_` 存放后端凭据。

从仓库根目录执行：

```sh
npm ci
npm run migrate --workspace @d-blog/server
npm run dev:server
# 另一个终端
VITE_BASE_PATH=/Blog/ npm run dev:cloud
```

上述 npm 适配器加载根 `.env`。也可以在 `packages/server` 直接使用 Go；此时需自行通过进程环境注入配置：

```sh
go run ./cmd/server migrate
go run ./cmd/server serve
go build -trimpath -o dist/dblog-server ./cmd/server
./dist/dblog-server healthcheck
```

`APP_ORIGIN=http://localhost:3000`，API 默认 3001；Vite 只在 cloud 模式代理 `/api/`。
生产保持 `NODE_ENV=production`、HTTPS、host-only `__Host-` Cookie；该兼容变量不代表运行时依赖 Node。
不开放跨域凭据接口。进程收到 SIGTERM/SIGINT 后停止接受连接并等待在途请求。

## 测试

测试使用真实 PostgreSQL 网络连接；每个用例创建随机 schema，结束后删除，不读取生产数据。
数据库角色必须能创建 schema。请使用单独测试数据库：

```sh
# 示例仅用于隔离测试，端口不向公网发布
docker run --rm --name dblog-go-test -p 127.0.0.1:55432:5432 \
  -e POSTGRES_PASSWORD=isolated-test -e POSTGRES_DB=dblog_test postgres:17.7-alpine
# 另一个终端，仓库根目录执行
TEST_DATABASE_URL='postgresql://postgres:isolated-test@127.0.0.1:55432/dblog_test?sslmode=disable' npm run test:server
npm run typecheck
```

`npm run test:server` 执行 `go test -race -count=1 ./...`，`typecheck` 对 Go 执行 `go vet`。
未设置 `TEST_DATABASE_URL` 时，本地明确跳过 SQL 集成用例，只运行不依赖数据库的测试；CI 缺少此变量直接失败。
CI 和手动云端发布内置 PostgreSQL service，必须通过 SQL 集成用例才可发布。
图片上传需要执行 `020_uploaded_images.sql` 迁移，并部署前端、API 和 Nginx 配置。图片二进制及元数据保存在 PostgreSQL 中，随数据库备份，不依赖容器本地目录。上传和图片列表仅登录后开放（系统账号无需绑定 GitHub）；每张图片先复用浏览器图片压缩，再经服务端校验、编码后入库，最长边 1920px、上传体积上限 16MiB。JPEG 和 PNG 保持格式；WebP 转 PNG 保留透明度。图片链接使用随机标识，持有链接的人可以查看和引用，图片库按账号隔离。
测试覆盖 PKCE、授权重放/过期、Cookie、CSRF、会话替换/注销、旧会话、账号隔离、去重、非法事件、清理、故障脱敏、事务回滚及并发迁移。
Trend 集成测试覆盖真实 JSONB 保存、并发版本比较、mutation 幂等、账号隔离、严格输入、跨源白名单、专用 PKCE code 的重放/过期和会话撤销。
真实 GitHub 授权仍需浏览器生产验收，测试不提供假登录端点。

## 接口与兼容

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | /api/v1/health | 数据库就绪检查 |
| GET | /api/v1/me | 当前用户，未登录返回 user:null |
| GET | /api/v1/auth/github/start | 创建一次性授权事务，跳转 GitHub |
| GET | /api/v1/auth/github/callback | 消费 state、换取身份、创建 7 天会话 |
| POST | /api/v1/auth/logout | 撤销会话并清除 Cookie |
| POST | /api/v1/events/batch | 登录后上报 1–20 个页面事件 |
| GET | /api/v1/me/events | 本账号最近 20 条记录 |
| GET | /api/v1/trend/dashboard | 本账号的配置、版本号与更新时间 |
| PUT | /api/v1/trend/dashboard | 比较 baseRevision 并保存配置，冲突返回 409 与云端快照 |
| GET | /api/v1/trend/connect | 登录云端并向白名单来源的弹窗 opener 返回一次性 code |
| POST | /api/v1/trend/exchange | S256 PKCE code 交换来源绑定的 1 小时 Trend token |
| DELETE | /api/v1/trend/session | 撤销当前来源的 Trend token |

非 Trend POST 必须携带与 APP_ORIGIN 精确相同的 Origin。事件只接受 eventId/name/path/occurredAt，
不接受 user_id、任意 properties、查询参数或 fragment。账号始终取自服务端会话。
OAuth 仅请求公开身份；state 10 分钟一次性使用，S256 PKCE，禁止跟随携带凭据的重定向。
会话有效期 7 天，仅保存 SHA-256 十六进制摘要；Cookie 名、格式与旧 Node 后端一致。
用户、新会话、旧会话撤销和 login_success 事件在同一数据库事务提交。
不输出 Cookie、密码、连接串、OAuth code/token/secret 或完整请求 URL。

Trend 跨源仅允许 `TREND_ALLOWED_ORIGINS` 的精确 origin，使用 `Authorization: Bearer ...`，不携带跨源 Cookie。
同源 dashboard 可使用既有 Cookie。所有账号从服务端会话解析，不接受客户端 user_id。
PUT JSON 为 `{baseRevision, mutationId, state}`，state 是 Trend 导出的 version:1 配置；
最大 2 MiB、50 类别、每类 500 条目，数值必须有限，字段、指标、单位与 ID 严格校验。
重复提交相同 mutation 返回同一版本；其他设备已更新时返回 409，不覆盖新版本。
token 仅存摘要且关联原会话，退出和过期会使其失效；code 有效期 60 秒，一次性消费。

沿用原 `001_initial.sql`、`schema_migrations` 和迁移锁 7102026；新增 `002_trend_sync.sql`，无数据格式转换或数据卷重建。
`migrate` 只需 DATABASE_URL；SQL 内嵌到二进制。启动不自动执行迁移，由 Compose 先迁移、再启 API。
每小时清理过期 OAuth state、会话、Trend code/token 和 90 天前事件，失败脱敏记录并于下周期重试。
限流仍按后端连接来源聚合：120 次/分钟，授权入口 10 次/分钟，不信任 X-Forwarded-For。

生产镜像和部署步骤见 [部署说明](../../deploy/cloud/README.md)。
