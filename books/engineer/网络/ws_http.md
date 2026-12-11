---
id: page_network_ws_http_0x01
title: WebSocket 与 HTTP：差异、选型与面试
order: 1
---

# WebSocket 与 HTTP：差异、选型与面试

HTTP 和 WebSocket 都是应用层协议。HTTP 提供请求、响应、方法、状态码等语义；WebSocket 建立连接后提供双向消息通信。**HTTP 可以复用长连接，也可以流式返回数据；WebSocket 可以实时推送，也可以实现历史查询。**

选型时应先判断业务需要的是一次查询、单向事件流，还是持续双向交互，再比较已有协议能力、运维成本和失败恢复要求。不能仅凭“WebSocket 实时性好”就决定所有接口都使用它。

本文按“概念 → 通信过程 → 请求关联 → 选型与成本 → 恢复与工程实践”的顺序展开。图中的消息、请求 ID 和时间范围是教学示例；最后的 Hyperliquid 部分结合 CAM 代码说明实际用法。

## 1. 先分清 HTTP、WebSocket 和 REST

| 名称      | 属于什么   | 主要定义什么                                         |
| --------- | ---------- | ---------------------------------------------------- |
| HTTP      | 应用层协议 | 请求与响应、方法、状态码、头部、缓存和内容协商等     |
| WebSocket | 应用层协议 | 建连握手、消息帧、双向通信、Ping/Pong 和关闭过程等   |
| REST      | 架构风格   | 客户端与服务端、无状态交互、统一接口、缓存等设计约束 |

REST 不是与 HTTP 并列的一种传输协议。很多团队把普通 HTTP JSON 接口称为 REST 接口，但它们不一定满足所有 REST 约束。本文说“HTTP 查询”时，也包含这种常见接口。[参考：REST 的定义][mdn-rest]

```mermaid
flowchart TD
    API["业务接口设计"] --> H["HTTP 接口<br/>查询、写入、流式响应"]
    API --> W["WebSocket 接口<br/>双向消息、订阅与推送"]
    R["REST 架构风格"] -. "常用 HTTP 实现" .-> H
    H --> H12["HTTP/1.1、HTTP/2<br/>常见部署基于 TCP；HTTPS 使用 TLS"]
    H --> H3["HTTP/3<br/>基于 QUIC / UDP"]
    W --> WC["经典方式：HTTP/1.1 握手<br/>成功后传输 WebSocket 帧"]
    classDef light fill:#eef6ff,stroke:#7a9bbf,color:#22334a;
    classDef focus fill:#eeeaff,stroke:#9686bd,color:#34284d;
    class API,H,W,H12,H3,WC light;
    class R focus;
```

图只展示常见关系。WebSocket 还可以通过扩展 CONNECT 建立在 HTTP/2、HTTP/3 的一个流上，因此“WebSocket 永远独占一个 TCP 连接”也不是对所有协议版本都成立。[RFC 8441][rfc-ws-h2]、[RFC 9220][rfc-ws-h3] 定义了这些扩展，实际是否采用取决于客户端、服务端和中间代理的支持。

## 2. HTTP：请求响应不等于每次重新建连

### 2.1 一个请求如何完成

例如查询一段时间的成交：

```http
GET /trades?start=10:00&end=11:00 HTTP/1.1
Host: api.example.com
Accept: application/json
```

服务端接收请求后，查询数据并返回状态码、头部及响应体。客户端可以继续发起其他请求。

**HTTP/1.1 默认支持持久连接。**多个请求可以复用同一个 TCP 连接；连接也可能因为空闲超时、错误或服务端策略而关闭。客户端通常使用连接池，不必每次请求都进行 TCP/TLS 握手。[参考：HTTP/1.x 连接管理][mdn-http-connection]

```mermaid
%%{init: {"theme":"base","themeVariables":{"actorBkg":"#eef6ff","actorBorder":"#7a9bbf","actorTextColor":"#22334a","signalColor":"#64748b","signalTextColor":"#334155","noteBkgColor":"#f5f3ff","noteTextColor":"#34284d","noteBorderColor":"#b5a7cb"},"sequence":{"mirrorActors":false}}}%%
sequenceDiagram
    participant C as 客户端
    participant S as 服务端
    C->>S: 建立 TCP；HTTPS 还需 TLS
    C->>S: 请求 A：查询成交
    S-->>C: 响应 A：成交结果
    Note over C,S: 连接保持打开，后续请求复用连接
    C->>S: 请求 B：查询余额
    S-->>C: 响应 B：余额结果
    Note over C,S: 请求响应的边界，与连接的生命周期是两件事
```

这张图采用 HTTP/1.1 顺序请求作为示例，不代表 HTTP 只能串行调用。

### 2.2 HTTP/2 和 HTTP/3 又做了什么

| 版本     | 连接与并发特点                           | 面试边界                                              |
| -------- | ---------------------------------------- | ----------------------------------------------------- |
| HTTP/1.1 | 持久连接；常见客户端通过连接池并发       | 同连接管线化要求响应按序，实践中使用受限              |
| HTTP/2   | 一个连接承载多个流；支持帧交错与头部压缩 | TCP 丢包仍可能让多个流一起等待                        |
| HTTP/3   | 在 QUIC 上承载多个流                     | 减少 TCP 式跨流队头阻塞，仍受带宽、拥塞和业务处理影响 |

HTTP/2 的 Stream ID 可以区分并发请求与响应，应用通常不用自己维护这一层协议关联。[参考：HTTP 的演进][mdn-http-evolution]

**HTTP 无状态不等于服务端没有任何状态。**HTTP 接口仍可以使用 Cookie、Token、数据库会话等。REST 的无状态约束主要要求一次请求携带处理它所需的上下文，而不是要求数据库或业务系统完全没有状态。

## 3. WebSocket：握手之后是双向消息

### 3.1 经典 HTTP/1.1 握手

下面使用 RFC 6455 中的示例值说明握手，示例中的 Key 不是账号凭据：

```http
GET /chat HTTP/1.1
Host: server.example.com
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13
```

服务端接受升级后返回：

```http
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

成功之后，这条经典连接上交换的是 WebSocket 帧。不能把每一条 WebSocket 消息都理解成一次 HTTP 请求，也不能把 `101` 当成所有 WebSocket 建连方式的固定响应；HTTP/2、HTTP/3 扩展 CONNECT 使用不同的建立流程。[RFC 6455][rfc-ws]、[RFC 8441][rfc-ws-h2]

```mermaid
%%{init: {"theme":"base","themeVariables":{"actorBkg":"#eef6ff","actorBorder":"#7a9bbf","actorTextColor":"#22334a","signalColor":"#64748b","signalTextColor":"#334155","noteBkgColor":"#f5f3ff","noteTextColor":"#34284d","noteBorderColor":"#b5a7cb"},"sequence":{"mirrorActors":false}}}%%
sequenceDiagram
    participant C as 客户端
    participant S as 服务端
    C->>S: HTTP/1.1 Upgrade 请求
    S-->>C: 101 Switching Protocols
    Note over C,S: 开始双向传输 WebSocket 消息
    C->>S: 订阅成交事件
    S-->>C: 推送成交 E1
    S-->>C: 推送成交 E2
    C->>S: 查询或发送业务命令
    S-->>C: 返回命令结果
    C->>S: 协议层 Ping
    S-->>C: 协议层 Pong
```

“订阅成交”属于应用协议，不是 WebSocket 自带的业务功能。JSON 只是常见消息格式之一，WebSocket 同样可以传输二进制数据。

### 3.2 帧、消息和 TCP 的关系

- TCP 提供字节流；一次 TCP 读取不一定正好读到一条完整业务消息。
- WebSocket 在其上定义帧和消息边界，一条消息可以由多个帧组成。
- 协议层定义了 Ping、Pong、Close 等控制帧。
- 经典 RFC 6455 客户端发往服务端的帧需要掩码，服务端发往客户端的帧不使用该掩码。
- **掩码不是加密，握手中的 Key 也不是业务鉴权。**需要传输保护时使用 `wss`，业务仍需认证与授权。

协议层 Ping/Pong 与应用消息 `{"method":"ping"}` 是两个层次。浏览器原生 WebSocket API 不提供直接发送协议 Ping 的方法；很多服务因此还定义应用层心跳。Go 等服务端客户端库可能提供协议层 Ping。

## 4. 对比时真正应该看哪些维度

| 维度         | HTTP 接口                              | WebSocket 接口                                         |
| ------------ | -------------------------------------- | ------------------------------------------------------ |
| 基本通信模型 | 请求与响应；响应也可以持续流式传输     | 建连后双方可以独立发送消息                             |
| 连接复用     | HTTP/1.1 持久连接，HTTP/2、HTTP/3 多流 | 经典方式长期保持连接；也有 H2/H3 承载方式              |
| 实时更新     | 轮询、长轮询、SSE、流式响应等          | 订阅后可以主动推送                                     |
| 历史查询     | 常见，适合参数过滤与分页               | 同样可实现，需要对方提供查询消息协议                   |
| 请求关联     | HTTP 库处理请求响应关系                | 应用协议或 SDK 通常定义请求 ID、响应类型               |
| 错误表达     | HTTP 状态码、头部和业务错误体          | 握手阶段可用 HTTP 错误；建连后使用关闭码或业务错误消息 |
| 缓存         | 有标准缓存语义与成熟代理生态           | 通常由应用定义缓存与同步机制                           |
| 横向扩展     | 请求路由和网关生态成熟                 | 支持负载均衡，但需考虑长连接、状态归属与恢复           |
| 断线后的数据 | 可重新查询；写操作要考虑幂等           | 重连本身不补消息，需重放、游标或补偿查询               |
| 维护成本     | 连接池、超时、重试、鉴权与限流等       | 另需关注订阅状态、重连、消息路由和积压控制             |

这些是常见工程差异，不是能力上的绝对禁止。HTTP 接口也可能复杂，成熟的 WebSocket SDK 也可以封装大部分连接与请求管理工作。

## 5. 请求 ID：一个常见且可封装的解法

### 5.1 为什么要知道响应属于哪个请求

同一个 WebSocket 连接可以同时发送余额查询和订单查询。服务端可能并发执行它们，订单查询先完成，因此先返回订单响应。

**TCP 有序指的是字节按服务端实际发送顺序到达；它不要求服务端按请求的发起顺序完成业务。**

为每个请求分配一个 ID，并让服务端原样返回这个 ID，就能完成关联：

```json
{ "type": "request", "request_id": 101, "action": "get_balance" }
```

```json
{ "type": "request", "request_id": 102, "action": "get_orders" }
```

```json
{ "type": "response", "request_id": 102, "data": { "orders": [] } }
```

客户端维护的对应表可以理解为：

```text
pending[101] → 余额查询正在等待的 Channel / Future / 回调
pending[102] → 订单查询正在等待的 Channel / Future / 回调
```

收到 `request_id=102` 后，把结果交给订单调用的等待者，再删除 `pending[102]`。

```mermaid
%%{init: {"theme":"base","themeVariables":{"actorBkg":"#eef6ff","actorBorder":"#7a9bbf","actorTextColor":"#22334a","signalColor":"#64748b","signalTextColor":"#334155","noteBkgColor":"#f5f3ff","noteTextColor":"#34284d","noteBorderColor":"#b5a7cb"},"sequence":{"mirrorActors":false}}}%%
sequenceDiagram
    participant B as 余额调用
    participant O as 订单调用
    participant C as 客户端请求管理
    participant S as 服务端
    B->>C: 注册 pending[101]
    C->>S: 查询余额，request_id=101
    O->>C: 注册 pending[102]
    C->>S: 查询订单，request_id=102
    S-->>C: 先返回 response(102)
    C-->>O: 交给 pending[102]，删除记录
    S-->>C: 后返回 response(101)
    C-->>B: 交给 pending[101]，删除记录
```

注册等待者应在发送请求前完成，避免响应已经回来，但对应记录尚未建立。

### 5.2 还需要处理的边界

| 情况           | 应用或 SDK 应做什么                                  |
| -------------- | ---------------------------------------------------- |
| 并发请求       | 未完成请求的 ID 在关联范围内不能冲突                 |
| 请求超时       | 通知等待者，清理 pending 记录                        |
| 连接断开       | 让受影响的等待者得到明确结果；按业务规则决定是否重试 |
| 响应迟到或重复 | 忽略、记录或按协议处理，不能再次完成同一个等待者     |
| 服务端主动推送 | 用消息类型或独立处理器与请求响应区分                 |

请求 ID 解决的是**一次调用的响应关联**。写操作的幂等键解决的是**重试不能重复执行业务**，两者不能混为一谈。一个写操作重试时可以有新的请求 ID，但通常需要保留相同的业务幂等键。

**“返回 `{request_id, response}` 不就可以了吗？”——可以，这正是常见解法。**这层基础设施不一定难，很多 SDK 已经实现。它不能单独作为“必须保留 HTTP”的决定性理由。

连接第三方服务时，要遵守对方已经定义的 ID、频道或消息匹配规则，不能只在客户端加一个字段，就假设对方一定原样返回。

## 6. 可以全部使用 WebSocket，为什么仍经常保留 HTTP

### 6.1 技术上可以统一

如果客户端和服务端都由团队控制，完全可以在 WebSocket 上定义查询、写入、分页、错误、鉴权和取消协议。能否统一不是技术障碍，关键是统一之后有没有实际收益。

已有成熟 WS RPC 协议、连接基础设施和匹配业务需求时，统一使用 WebSocket 可能合理。对偶尔执行的 CRUD、文件下载、开放接口等，HTTP 往往可以直接利用已有工具与网关。

### 6.2 成本主要在哪里

1. **协议与生态。**HTTP 已有方法、状态码、头部、缓存等约定，网关、监控、调试工具支持成熟。WebSocket 可以实现对应能力，但要选择现成子协议或定义业务消息约定。
2. **连接和订阅管理。**长期 WS 连接需要管理心跳、空闲超时、订阅恢复与积压。HTTP 持久连接也占资源，不能把两者讲成“HTTP 不占连接资源”。
3. **部署和升级。**WS 长连接会长期落在一个终端节点上，需要考虑扩容、发布时连接排空和重连。HTTP 网关可以独立路由业务请求，具体仍取决于部署方式。
4. **调用方兼容性。**浏览器、第三方脚本、合作方、下载工具等对 HTTP 的支持普遍。是否统一，要考虑接口使用者的接入成本。
5. **已有上游能力。**某交易所只把历史查询暴露为 HTTP 接口时，不能因为客户端偏好 WS 就改变它的能力边界。

WebSocket 可以做负载均衡，也可以做无状态业务处理。只有把订阅或会话状态保存在节点内存中时，才更需要关注状态迁移或重建；不能笼统地说所有 WS 服务都必须使用粘性会话。

## 7. 发送成本和实时性：需要分开计算

### 7.1 相同历史数据，两者都需要发送

假设需要查询昨天 10:00–11:00 的成交：

- HTTP 可以把时间范围放入请求参数，返回匹配结果。
- WebSocket 可以发送历史查询消息，返回相同结果。
- 两种方式都要传输这批业务数据，区别主要在协议封装、连接、压缩和应用设计。

如果设计成“一建立连接就推送全部历史”，确实可能浪费客户端不需要的数据。这是接口设计导致的浪费，不是 WebSocket 必须采用的行为。WS 也可以按需查询和分页。

### 7.2 WebSocket 常见收益是减少轮询等待和空请求

```mermaid
%%{init: {"theme":"base","themeVariables":{"actorBkg":"#eef6ff","actorBorder":"#7a9bbf","actorTextColor":"#22334a","signalColor":"#64748b","signalTextColor":"#334155","noteBkgColor":"#f5f3ff","noteTextColor":"#34284d","noteBorderColor":"#b5a7cb"},"sequence":{"mirrorActors":false}}}%%
sequenceDiagram
    participant P as HTTP 轮询客户端
    participant S as 事件服务
    participant W as WS 订阅客户端
    W->>S: 建连并订阅
    P->>S: 第一次查询
    S-->>P: 暂无新事件
    Note over S: 新事件产生
    S-->>W: 推送新事件
    Note over P: 还在等待下一次轮询
    P->>S: 第二次查询
    S-->>P: 返回新事件
```

仅考虑轮询等待、且查询和服务都正常时，新事件可能等待接近一个轮询周期才被发现。WS 可以减少这部分等待，但仍存在网络传输、排队、业务处理和落库耗时。

### 7.3 性能比较应看整个链路

| 成本或指标 | 应比较的内容                                            |
| ---------- | ------------------------------------------------------- |
| 握手       | 连接是否复用，是否频繁断开，TLS 建立成本                |
| 协议开销   | HTTP 头部、WS 帧、H2/H3 头部压缩、协商压缩策略          |
| 业务数据   | 返回多少条，是否过滤、分页或合并；两者均有 payload 成本 |
| 空请求     | 轮询多久一次，多少响应没有变化                          |
| 长连接资源 | 连接数、缓冲区、心跳、代理资源和状态记录                |
| 延迟       | 从事件产生到应用成功处理的 P95/P99，而非只看 send 耗时  |
| 恢复成本   | 重连、重新订阅、重放、补齐和重复数据处理                |

不能只把 WS 与“每次重建 TCP 的 HTTP/1.0 短连接”比较。现代 HTTP 连接复用和多路复用已经减少很多开销；最终应依据真实流量与压测结果判断。

## 8. 可靠传输不等于业务消息可靠交付

### 8.1 为什么 TCP 有序可靠，仍会缺业务数据

经典 WebSocket 使用 TCP，TCP 可以在连接内重传并按序交付字节，但它不能保证：

- 服务端在客户端断线期间产生的事件已经持久保存。
- 客户端收到消息后，业务处理和数据库提交已经成功。
- 进程崩溃后，订阅位置和处理进度还能恢复。
- 客户端重连后，服务端一定会补发所有遗漏消息。

HTTP 也没有自动保证所有业务操作成功。比如下单请求超时，服务端可能已经下单成功，只是响应没有到达；盲目重试可能重复下单。

**传输失败、处理失败和结果不确定是不同的问题。**

### 8.2 需要补哪些应用机制

下面是一种通用设计，不代表 WebSocket 协议自带这些能力，也不代表所有上游都支持按游标重放：

```mermaid
flowchart TD
    E["事件产生"] --> L["持久事件日志<br/>保存可重放范围"]
    L --> W["WS 推送"]
    W --> P["客户端处理并提交结果"]
    P --> C["推进已提交游标"]
    W -. "断线或处理失败" .-> R["恢复流程"]
    C -. "恢复起点" .-> R
    R --> A["按游标重放<br/>或主动查询补齐"]
    A --> D["按事件 / 业务键去重"]
    D --> P
    classDef light fill:#eef6ff,stroke:#7a9bbf,color:#22334a;
    classDef focus fill:#eeeaff,stroke:#9686bd,color:#34284d;
    class E,L,W,P,C,R,A light;
    class D focus;
```

恢复时要关注以下几点：

1. 游标最好表达“业务结果已提交”，不能仅表示“消息已收到”。
2. 对同一事件允许重放，再通过持久幂等规则避免重复产生业务效果。
3. 查询和实时流存在重叠时，需要统一去重键，并处理恢复过程中新产生的事件。
4. 上游有保存时长或条数上限时，应标记无法补齐的缺口。
5. 写操作重试要有业务幂等设计；请求 ID 本身不自动提供幂等。

如果业务结果和游标存储在不同系统，还需考虑“结果成功、游标失败”等部分成功情况。共同事务、可重放机制或其他一致性设计应按实际存储边界选择。

## 9. 只有服务端推送时，还可以考虑 SSE

HTTP 不只能做定时轮询。SSE 使用一个持续的 HTTP 响应，以 `text/event-stream` 形式向客户端发送事件。[参考：SSE][mdn-sse]

| 需求                           | 常见选择          | 选择理由                                        |
| ------------------------------ | ----------------- | ----------------------------------------------- |
| 一次查询、CRUD、文件传输       | HTTP 接口         | 请求响应及工具生态适合                          |
| 服务端向浏览器持续推送文本事件 | SSE               | 基于 HTTP；EventSource 有事件 ID 和自动重连机制 |
| 双方频繁主动发送消息           | WebSocket         | 适合持续双向交互                                |
| 实时事件与历史核对都需要       | 实时流 + 主动查询 | 分别处理及时性和可恢复范围                      |

SSE 的流本身是服务端到客户端单向的，客户端仍可通过其他 HTTP 请求发送命令。它的自动重连和 Last-Event-ID 也不能单独保证事件完整，服务端仍需有可重放的数据和明确恢复逻辑。

因此，面试中不要说“需要服务端推送就只能用 WebSocket”。

## 10. 工程实现中的重点

### 10.1 心跳、重连与积压

| 项目       | 应明确的设计                                           |
| ---------- | ------------------------------------------------------ |
| 心跳       | 使用协议层还是应用层；超时阈值与代理空闲超时如何匹配   |
| 重连       | 退避与抖动，避免客户端同时重连；重连成功不等于恢复完成 |
| 订阅恢复   | 鉴权更新、重新订阅、快照与增量如何衔接                 |
| 背压       | 消费速度不足时如何限速、合并、暂停、断开或重放         |
| 消息路由   | 请求响应、主动事件、错误与控制消息如何区分             |
| 并发       | 并发读写限制遵守所用库约定；请求管理表需正确同步       |
| 发布与扩容 | 连接排空、状态恢复、共享出口限制和容量预算             |

**背压**是下游处理不过来时，把压力传回上游或限制缓冲增长的机制。不能用无限增长的内存队列解决慢消费者问题。浏览器传统 WebSocket API 不提供自动的接收背压控制；发送缓冲量可以通过 `bufferedAmount` 观察，但这也不是业务完成确认。[参考：WebSocket API][mdn-ws-api]

是否可以丢弃或合并消息取决于业务：最新价格展示与成交账本的要求不同。账本记录通常需要持久保存、重放和幂等处理。

### 10.2 鉴权和观测

HTTP 和 WebSocket 都需要业务鉴权。WS 可以在握手阶段使用支持的鉴权信息，也可以通过应用首帧或短期票据建立身份；还要定义权限变化、凭据过期和重新订阅行为。

浏览器原生 WebSocket 构造器不能像普通 HTTP 请求库一样随意设置自定义 Authorization 头，具体认证方式要与服务端协议匹配。服务端还应校验浏览器 Origin；Origin 校验不是用户身份认证，也不能直接把 HTTP 的 CORS 配置当成所有 WS 鉴权规则。

观测应区分连接、消息和业务处理三个层次：

- 连接：成功率、异常关闭、重连次数、恢复耗时。
- 消息：收发速率、积压、迟到响应、解析失败。
- 业务：处理成功率、事件到提交的延迟、重复记录、覆盖缺口。

一次请求 ID、一个业务幂等键和一条事件游标承担不同职责，不应因为它们都叫“ID”就混用。

## 11. 结合 Hyperliquid / CAM 理解双通道

本节依据 CAM 中的 `back/exgws_v1`、`back/exgws_processor` 与 `back/historytradev2` 代码整理。它描述代码可确认的链路，不代表所有环境的开关、参数和上线效果。

### 11.1 当前实际链路

- WS 注册入口在 `back/exgws_v1/exgws.go` 的 `ExgSvcMap`，`hyperliquidprop` 对应 Hyperliquid 适配器。
- 适配器在 `Login` 中读取实际账户地址、判断统一账户模式，订阅 `userFills` 和 `userTwapSliceFills`。
- WS 成交转换后经 Redis Streams 发布；消费端校验、去重并批量写入 WS 成交表，符合开关条件时也写主表。
- REST 在 `historytradev2` 中独立运行历史、近七天及手动抓取。
- REST 实时进度保存在 Redis；PostgreSQL 保存明细，并接收五分钟周期的进度快照。

```mermaid
flowchart TD
    subgraph EX["外部：Hyperliquid"]
        EW["WS 账户成交频道"]
        EH["HTTP 历史查询接口"]
    end
    subgraph APP["CAM 应用模块"]
        WA["WS 适配器<br/>订阅、账户路由、成交转换"]
        WP["WS 消费模块<br/>校验、去重、批量写入"]
        RP["REST 抓取策略<br/>历史、近七天、手动任务"]
        SS["周期状态同步<br/>每五分钟读取进度"]
    end
    MQ[("Redis Streams<br/>成交消息队列")]
    RC[("Redis<br/>实时轮次与游标")]
    PG[("PostgreSQL<br/>成交明细与进度快照")]
    EW --> WA
    WA --> MQ
    MQ --> WP
    WP --> PG
    RP -- "按条件主动查询" --> EH
    EH -- "返回历史结果" --> RP
    RP --> PG
    RP <-->|"读写实时进度"| RC
    RC --> SS
    SS --> PG
    classDef light fill:#eef6ff,stroke:#7a9bbf,color:#22334a;
    classDef store fill:#f7f8fa,stroke:#94a3b8,color:#334155;
    class EW,EH,WA,WP,RP,SS light;
    class MQ,RC,PG store;
```

图中把应用模块、MQ、Redis 进度和数据库分别列出，避免把通信协议、调度状态与存储职责混在一起。

### 11.2 面试时不能讲错的几个点

**第一，当前是 WS 明细入库与 REST 独立抓取。**配置中的 `delay_time: 2m` 控制近七天策略距离上次正常完成的最小轮次间隔，不能把它讲成“WS 两分钟聚合后才触发 REST”。

**第二，重连不代表历史都能补回。**官方 `userFillsByTime` 每次最多返回 2000 条，仅能查询最近 10000 条成交；`userTwapSliceFills` 返回最近最多 2000 条。首次接入、高频账户或长时间故障都可能超出回溯范围，本地配置更长时间也不能突破接口能力。[Hyperliquid Info API][hl-info]

**第三，快照不应一概丢弃。**官方 WS 订阅可能先返回 `isSnapshot: true` 的历史快照。快照可以帮助首次启动或恢复，但与已处理数据重叠时需要幂等过滤。[Hyperliquid 订阅说明][hl-subscriptions]

**第四，第三方协议已经决定响应如何匹配。**当前适配器的 `doRequest` 通过频道和 `MatchFunc` 匹配消息；不是所有请求都由我们自由定义 `{request_id, response}`。

| 代码入口                                                                        | 核对内容                                            |
| ------------------------------------------------------------------------------- | --------------------------------------------------- |
| `back/exgws_v1/hyperliquidprop/lib.go`                                          | `Login`、`doRequest`、`MessageHandler`、`PackTrans` |
| `back/exgws_v1/common/utils.go`                                                 | 成交封装和 MQ 发布                                  |
| `back/exgws_processor/processor/historytrade_processor/data_processor_batch.go` | 批量消费与写库                                      |
| `back/historytradev2/db_internal/insert.go`                                     | 唯一约束冲突忽略与分批写入                          |
| `assets/configuration/htv2/hyperliquidprop.yml`                                 | 历史查询子类型和轮次间隔                            |
| `back/historytradev2/exg_loop/loop_info.go`                                     | `DelayTimeDur` 的实际判断                           |
| `back/historytradev2/exg_loop/inner_queue.go`                                   | 进度快照周期回写                                    |

这里保留相对代码路径便于查阅；项目的个人贡献和上线收益应另外依据实际工作记录补充。

## 12. 面试选型：先回答业务需要什么

```mermaid
flowchart TD
    N["明确业务通信需求"] --> Q{"主要是一次查询、写入<br/>或文件传输？"}
    Q -- "是" --> H["通常优先 HTTP<br/>也评估已有 WS RPC 能力"]
    Q -- "否" --> D{"需要双方持续<br/>主动发送消息？"}
    D -- "是" --> W["评估 WebSocket"]
    D -- "否" --> S["评估 SSE / HTTP 流式响应"]
    H --> R{"是否需要核对历史<br/>或恢复遗漏事件？"}
    W --> R
    S --> R
    R -- "是" --> C["设计主动查询或重放<br/>确认回溯范围与幂等"]
    R -- "否" --> O["按延迟、容量、生态<br/>和运维成本验证方案"]
    C --> O
    classDef light fill:#eef6ff,stroke:#7a9bbf,color:#22334a;
    classDef focus fill:#eeeaff,stroke:#9686bd,color:#34284d;
    class N,Q,H,D,W,S,R,C light;
    class O focus;
```

图展示常见优先级，不意味着某种协议不能实现其他需求。上游已有协议、团队 SDK 和部署条件可能改变选择。

### 12.1 三十秒回答

> HTTP 和 WebSocket 都是应用层协议。HTTP 提供请求响应和成熟的接口语义，也能复用连接、并发请求和流式返回；WebSocket 建连后支持双方主动发送消息，适合持续双向交互。两者都能查历史数据，请求 ID 也能解决 WS 的响应关联，因此选型主要看业务模式、已有生态、维护成本和恢复要求。实时推送不等于业务数据完整，还需要幂等、游标和重放或补齐机制。

### 12.2 高频追问

| 面试问题                                | 回答重点                                                         |
| --------------------------------------- | ---------------------------------------------------------------- |
| WebSocket 更实时，为什么不全用它？      | 技术上可统一；评估收益、协议生态、连接维护、调用方和上游能力     |
| 是因为历史数据通过 WS 发送成本高吗？    | 相同数据都有传输成本；无条件推全部历史是应用设计问题             |
| 返回 request_id 不就可以关联响应吗？    | 可以；客户端记录等待者并处理超时、断线、迟到响应，可由 SDK 封装  |
| HTTP 是短连接，WS 是长连接吗？          | 不能这样绝对区分；HTTP/1.1 持久连接、H2/H3 多路复用              |
| HTTP 能服务端推送吗？                   | 可以通过 SSE、流式响应等；不能把 HTTP 等同于定时轮询             |
| TCP 有序，为什么响应能先后不同？        | 服务端可并发处理；TCP 保证实际发送的字节顺序，不保证业务完成顺序 |
| WebSocket 能保证不丢消息吗？            | 不提供持久事件交付保证；要看保存、重放、幂等和提交游标           |
| 重连后重新订阅就恢复了吗？              | 连接恢复、订阅恢复、数据恢复是不同阶段                           |
| WS 不能缓存或负载均衡吗？               | 可以；HTTP 有标准生态，WS 通常需要应用层约定及状态管理           |
| WebSocket 一定比 HTTP 快吗？            | 不一定；比较现代 HTTP、真实流量、排队和端到端延迟                |
| WS 请求 ID 等于幂等键吗？               | 不等于；一次调用关联和业务重复执行控制是不同职责                 |
| HTTP/2 能否直接用 Upgrade + 101 建 WS？ | H2 不使用 H1 的连接级升级方式；需扩展 CONNECT，支持情况另核对    |

### 12.3 深入追问时的表达顺序

先说**协议提供的能力**，再说**应用补充的机制**，最后说**项目采用的实现和边界**。

例如：“WebSocket 提供双向消息；业务通过事件 ID、持久日志和幂等处理恢复；当前 Hyperliquid 接入使用 WS 与独立 REST 查询，但历史查询受最近条数限制。”

项目结果应使用真实指标支撑，例如事件到落库延迟、连接恢复耗时、消息积压、重复记录比例、回溯覆盖与人工修复情况。没有证据时，不填写虚构性能数字，也不宣称零丢失。

## 13. 参考资料

标准优先用于核对协议边界，MDN 用于理解常见实现与浏览器行为。Hyperliquid 文档用于核对上游能力，阅读时应留意接口后续变更。

- [RFC 6455：WebSocket 协议][rfc-ws]
- [RFC 8441：在 HTTP/2 上建立 WebSocket][rfc-ws-h2]
- [RFC 9220：在 HTTP/3 上建立 WebSocket][rfc-ws-h3]
- [MDN：REST 的定义][mdn-rest]
- [MDN：HTTP/1.x 连接管理][mdn-http-connection]
- [MDN：HTTP 的演进][mdn-http-evolution]
- [MDN：WebSocket API 与背压限制][mdn-ws-api]
- [MDN：Server-Sent Events][mdn-sse]
- [Hyperliquid：Info API][hl-info]
- [Hyperliquid：WS 订阅与快照][hl-subscriptions]

[rfc-ws]: https://www.rfc-editor.org/rfc/rfc6455
[rfc-ws-h2]: https://www.rfc-editor.org/rfc/rfc8441
[rfc-ws-h3]: https://www.rfc-editor.org/rfc/rfc9220
[mdn-rest]: https://developer.mozilla.org/en-US/docs/Glossary/REST
[mdn-http-connection]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Connection_management_in_HTTP_1.x
[mdn-http-evolution]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Evolution_of_HTTP
[mdn-ws-api]: https://developer.mozilla.org/en-US/docs/Web/API/WebSocket
[mdn-sse]: https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
[hl-info]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
[hl-subscriptions]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
