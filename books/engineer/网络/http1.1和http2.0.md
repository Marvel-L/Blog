---
id: page_network_http2_upgrade_0x01
title: HTTP/1.1 到 HTTP/2：主要升级与开发感知
order: 3
---

# HTTP/1.1 到 HTTP/2：主要升级与开发感知

## 总述：保留 HTTP 语义，改进消息在连接上的传输方式

**HTTP/2 保留了 HTTP 的方法、URL、状态码、缓存等核心语义，主要通过二进制分帧、Stream 多路复用和 HPACK 头部压缩，提高同一连接承载多个请求的能力。**两者通常都运行在 TCP 上，HTTP/2 并没有把业务接口变成另一种调用模型。

HTTP/1.1 已有持久连接，也可以通过多个 TCP 连接并发请求；管线化还允许在同一连接上连续发送请求，但响应必须按请求顺序返回。HTTP/2 将不同请求响应组织成独立的 Stream，让它们的帧在同一连接上交错传输。[HTTP/2 协议概述][http2]

可以先记住以下六项，再分别理解机制、开发感知和限制：

| 维度           | HTTP/1.1                                      | HTTP/2                                      | 需要记住的边界           |
| -------------- | --------------------------------------------- | ------------------------------------------- | ------------------------ |
| 消息组织       | 文本请求行、状态行和 Header；正文可以是二进制 | 二进制帧承载头部、正文及控制信息            | 二进制分帧不等于加密     |
| 并发方式       | 常通过多个连接并发；管线化响应仍按序          | 同一连接上多个 Stream 的帧可交错传输        | 仍存在 TCP 层队头阻塞    |
| 头部传输       | 每条消息独立发送文本 Header                   | HPACK 使用索引、动态表和可选 Huffman 编码   | 不负责压缩正文           |
| 流量与连接控制 | TCP 流控及实现自身的连接管理                  | 增加 Stream / 连接两级流控及控制帧          | 多路复用不代表无限并发   |
| Server Push    | 没有 HTTP/2 的资源推送机制                    | 规范支持预先推送客户端可能需要的资源        | 主流浏览器支持已大幅退出 |
| HTTPS 与协商   | 支持 HTTP，也支持 HTTPS                       | 支持明文及 TLS；浏览器主要使用 HTTPS + ALPN | 规范不强制 HTTPS         |

![HTTP/2 六项主要变化概览](./http2-upgrade-diagrams/01-overview.svg)

## 分述一：二进制分帧，为多路复用提供消息边界

### 升级了什么

HTTP/1.1 的请求行、状态行和 Header 使用文本格式，例如：

```http
GET /orders HTTP/1.1
Host: api.example.com
Accept: application/json
```

HTTP/2 不再按这种文本请求行组织消息。请求控制信息通过 `:method`、`:scheme`、`:authority`、`:path` 等伪头字段表达；响应状态通过 `:status` 表达。以下只是便于理解的解码结果，**不是线上发送的文本报文**：

```text
:method: GET
:scheme: https
:authority: api.example.com
:path: /orders
accept: application/json
```

头部经过 HPACK 编码，由 `HEADERS` 帧承载，较大的头部块可能继续使用 `CONTINUATION` 帧；正文由 `DATA` 帧承载。帧头固定为 9 字节，包含载荷长度、类型、标志和 Stream ID 等信息。[帧格式][http2-frames]

![HTTP 消息、二进制帧与 Stream 的关系](./http2-upgrade-diagrams/02-frames.svg)

### 从哪里感知

抓包并具备解密条件时，可以观察 `HEADERS`、`DATA`、Stream ID 和标志位。浏览器开发工具通常展示解码后的 Header；Go 业务代码仍通过 `r.Header`、`r.Body` 或 `resp.Body` 处理消息，不需要手动拼帧。

HTTP/2 使用帧及 `END_STREAM` 标志表达消息结束，**不使用 HTTP/1.1 的 `Transfer-Encoding: chunked`**。`Content-Length` 仍可以出现，但不能代替流结束机制。

### 需要注意的边界

HTTP/1.1 的正文也可以是图片、压缩数据或任意二进制内容，不能写成“HTTP/1.1 只能传文本”。分帧让边界和控制信息更明确，实际性能还受网络、负载和实现影响，不能仅凭“二进制”就保证更快。

HTTP/2 也不能继续发送 `Connection`、`Keep-Alive`、`Upgrade`、`Transfer-Encoding` 等连接相关字段；`TE` 只允许值为 `trailers` 的特例。[HTTP/2 字段规则][http2-fields]

## 分述二：Stream 多路复用，消除响应必须按请求顺序返回的限制

### 升级了什么

HTTP/1.1 需要区分三种情况：

1. **同连接逐次请求**：收到响应 A 后，再发送请求 B；即使连接可复用，也可能要等待。
2. **同连接管线化**：可以先发送 A、B，但响应必须先 A 后 B；A 慢时，B 的响应受到阻塞。
3. **多连接并发**：通过连接池在不同 TCP 连接上同时请求；因此不能说 HTTP/1.1 完全不支持并发。

HTTP/2 为每次请求响应交换分配一个 Stream，通过帧头中的 Stream ID 识别归属。不同 Stream 的帧可交错发送，响应 B 可以先于响应 A 完成，不必保持所有请求之间的全局响应顺序。

![HTTP/1.1 管线化与 HTTP/2 多路复用](./http2-upgrade-diagrams/03-multiplexing.svg)

图中 Stream 1 和 Stream 3 是两个客户端发起的请求。普通客户端请求使用奇数 Stream ID；Stream 0 用于连接级控制。Stream 是协议中的逻辑通道，不是为每个请求新建一条 TCP 连接。

### 从哪里感知

浏览器 Network 的请求时间线可以看到并发，但**只有并发时间线不足以证明多个请求共用一个 HTTP/2 连接**，还要结合 Protocol、连接标识或抓包判断。

Go 的 `http.Transport` 在协商到 HTTP/2 后，可以把并发调用放到同一连接的不同 Stream 上。HTTP 库负责帧收发和分流，服务端业务逻辑仍要自己管理数据库、锁以及业务并发。

### 需要注意的边界：HTTP/2 仍有 TCP 队头阻塞

HTTP/2 解决的是 HTTP 消息层“响应必须按序返回”的阻塞。底层 TCP 仍提供有序字节流：如果中间一段数据丢失，后续字节即使到达，也通常要等缺口补齐才能交给 HTTP/2 层。

由于多个 Stream 共用 TCP 连接，同一接收方向的多个 Stream 都可能受到影响。不能写成“HTTP/2 彻底解决了队头阻塞”。

![多个 HTTP/2 Stream 仍受 TCP 丢包影响](./http2-upgrade-diagrams/04-tcp-hol.svg)

此外，多个 Stream 共享带宽、TCP 拥塞控制和连接级流控；某个业务慢请求虽然不必阻塞其他响应的顺序，但共享资源仍可能产生竞争。HTTP/3 基于 QUIC，才进一步避免了 TCP 有序交付造成的这种跨流阻塞；它同样不保证完全没有等待。

## 分述三：HPACK 压缩头部，减少重复字段的传输

### 升级了什么

HTTP/1.1 每条消息独立发送文本 Header。连续请求同一服务时，`Host`、`User-Agent` 等字段常重复；Cookie 等字段也可能较大。

HTTP/2 使用 HPACK 编码头部，主要包含三种机制：

- **静态表**：预先定义常见字段名或字段名值对，可通过索引表示。
- **动态表**：在当前连接的编码上下文中保存可复用条目，后续消息可以引用。
- **可选的 Huffman 编码**：进一步编码字符串字面量，减少适合压缩的内容长度。

例如连续请求都带有 `x-client: interview-demo`，编码器可以先以带索引的字面量发送并加入动态表，后续再引用相应条目。这是可能采用的编码方式，并非所有字段都会进入动态表。[HPACK 规范][hpack]

![HPACK 在同一连接方向内复用头部条目](./http2-upgrade-diagrams/05-hpack.svg)

### 从哪里感知

业务代码通常仍看到正常的 Header 键值。HPACK 位于 HTTP 库内部，要观察压缩效果，需要看编码后的头部块长度，而不是仅比较 `r.Header` 里有多少字段。

Go 1.20.14 的 `net/http/h2_bundle.go` 中，`encodeAndWriteHeaders`、`encodeHeaders` 等实现负责将请求头交给 HPACK 编码器，再写出帧。

### 需要注意的边界

HPACK 压缩的是头部，正文压缩仍由 `Content-Encoding: gzip`、`br` 等机制负责。HPACK 也不提供加密，敏感信息的传输保护依赖 TLS 等机制。

动态表不是跨所有连接共享的缓存：新连接需要建立自己的上下文；同一连接的请求方向和响应方向也各有独立上下文。字段变化、表容量、条目淘汰和编码策略都会影响收益，不能承诺固定压缩比例。

## 分述四：两级流控和控制帧，管理共享连接中的多个 Stream

### 升级了什么

HTTP/1.1 依赖 TCP 流控限制整条连接的发送。HTTP/2 在此之上，增加协议层的接收窗口，让接收端控制 `DATA` 帧的发送量：

- **Stream 级窗口**：限制某个 Stream 还能发送多少数据。
- **连接级窗口**：限制所有 Stream 合计还能发送多少数据。

发送 `DATA` 时，两级窗口都必须有可用额度。接收端根据可接收容量，通过 `WINDOW_UPDATE` 增加窗口；额度不足时，发送端需要等待更新。[HTTP/2 流控][http2-flow]

![DATA 发送受到 Stream 和连接两级窗口限制](./http2-upgrade-diagrams/06-flow-control.svg)

HTTP/2 还提供专门的控制帧：

| 帧或设置                          | 作用                                                | 开发时的含义                           |
| --------------------------------- | --------------------------------------------------- | -------------------------------------- |
| `SETTINGS_MAX_CONCURRENT_STREAMS` | 声明允许对端发起的并发 Stream 数量                  | 同一连接的并发请求可能需要排队         |
| `RST_STREAM`                      | 终止指定 Stream                                     | 可以取消单个请求，不必直接关闭整条连接 |
| `GOAWAY`                          | 告知对端停止在该连接上发起新 Stream，并给出处理边界 | 可用于连接退出和服务发布               |
| `PING`                            | 连接探测等用途                                      | 不等于业务请求成功确认                 |

### 从哪里感知

流控、并发 Stream 上限和连接退出通常由 HTTP 库管理。业务层可能感知到等待、超时、取消或重试；需要结合协议日志判断它们是否与窗口、Stream 上限或连接状态有关。

Go 客户端可以通过请求的 `context` 取消调用。HTTP/2 通常能针对单个 Stream 取消，但服务端是否及时停止业务工作，仍取决于代码是否响应取消信号。

### 需要注意的边界

HTTP/2 流控针对 `DATA`，不是对所有帧统一限额。Stream 自身的窗口耗尽，通常只限制该 Stream；连接窗口耗尽，则会影响该发送方向的所有 Stream 的数据发送。

`WINDOW_UPDATE` 表示增加可发送容量，**不是“业务处理成功”或“数据已经落库”的 ACK**。HTTP/2 并发能力也不能代替业务限流。连接失败或收到 `GOAWAY` 后，重试还需结合处理边界、方法语义和业务幂等性。

## 分述五：Server Push 是资源预推送，介绍时需要注明支持现状

### 升级了什么

HTTP/2 规范允许服务端在处理页面请求时，预判客户端还需要 CSS、JavaScript 等资源，通过 `PUSH_PROMISE` 宣告对应请求，再在新的服务端 Stream 上发送资源响应。

这可以让资源在客户端明确请求之前开始传输，但也可能推送客户端已缓存或不需要的资源，浪费带宽。

![Server Push 的资源预推送机制与当前使用边界](./http2-upgrade-diagrams/07-server-push.svg)

### 从哪里感知

协议层可观察 `PUSH_PROMISE` 和推送 Stream，但必须先确认客户端和服务端都支持。**Chrome 从 106 版本起默认停用 HTTP/2 Server Push，主流浏览器已大幅退出支持。**它适合作为协议知识介绍，不适合无条件写成今天浏览器场景的常用性能优化。[Chrome 官方说明][push-removal]

目前更常见的方式是资源预加载，例如 `Link: </app.css>; rel=preload; as=style`；需要时也可结合 `103 Early Hints` 提前提示资源，具体取决于客户端和服务端支持情况。预加载提示与 Server Push 的直接发送资源不是同一机制。

### 需要注意的边界

Server Push 不是任意实时业务消息通道。HTTP/1.1 也能通过 SSE、长轮询等方式实现服务端消息传递；不能说“HTTP/1.1 完全无法主动推数据”。

面试时先说明二进制分帧、多路复用和 HPACK，再补充 Server Push 的设计与现状，避免把已退出的浏览器能力当成主要落地收益。

## 分述六：规范不强制 HTTPS，浏览器主要通过 TLS + ALPN 使用 HTTP/2

### 升级了什么

HTTP/1.1 和 HTTP/2 都可以运行在 TLS 之上；HTTP/2 规范也支持明文 TCP。安全性不能只按 HTTP 版本判断，需要看是否使用 TLS、证书校验及实际配置。

浏览器访问 HTTPS 服务时，通常在 TLS 握手中通过 ALPN 协商应用协议：客户端声明支持 `h2`、`http/1.1` 等，服务端选择双方支持的协议。协商为 `h2` 后，双方发送 HTTP/2 连接前言及 `SETTINGS`，再交换 HTTP/2 帧。[HTTP/2 启动规则][http2-start]

![HTTPS 连接通过 TLS 的 ALPN 协商 HTTP 版本](./http2-upgrade-diagrams/08-alpn.svg)

### 从哪里感知

浏览器 Network 的 Protocol 列可以看到 `h2` 或 `http/1.1`。Go 客户端应看实际返回的 `resp.Proto`，TLS 场景还可以查看 `resp.TLS.NegotiatedProtocol`；Go 服务端看入站 `r.Proto`。

客户端到网关、网关到后端可以使用不同版本。因此浏览器看到 `h2`，只说明浏览器与其直接 HTTP 对端使用 HTTP/2，不代表后端每一跳都是 HTTP/2。

### 需要注意的边界

主流浏览器主要在 HTTPS 连接上使用 HTTP/2，这是实现和部署选择，不能写成协议规范强制 HTTPS。

明文 HTTP/2 可以在事先明确对端支持的情况下，通过连接前言直接启动。当前 RFC 9113 已废弃旧规范中的 `Upgrade: h2c` 与 `HTTP2-Settings` 协商方式，阅读旧文章或工具参数时需区分。[版本识别与旧机制][http2-identification]

## Go 开发中如何确认：配置影响协商，构造出的 Proto 不代表真实版本

### 客户端与服务端分别看什么

以下示例在 Go 1.20 中可用；请求的实际结果可能是 HTTP/1.1，也可能是 HTTP/2，取决于对端及配置：

```go
package main

import (
    "fmt"
    "io"
    "log"
    "net/http"
    "time"
)

func main() {
    transport := http.DefaultTransport.(*http.Transport).Clone()
    client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
    defer transport.CloseIdleConnections()

    resp, err := client.Get("https://example.com/")
    if err != nil {
        log.Fatal(err)
    }
    defer resp.Body.Close()

    fmt.Println("实际 HTTP 版本:", resp.Proto)
    if resp.TLS != nil {
        fmt.Println("ALPN 协商结果:", resp.TLS.NegotiatedProtocol)
    }
    if _, err := io.Copy(io.Discard, resp.Body); err != nil {
        log.Fatal(err)
    }
}
```

服务端 Handler 可以记录 `r.Proto`。不要在 HTTP/2 的线上报文里寻找 `HTTP/2.0` 文本请求行；这里的 `HTTP/2.0` 是 Go 对解析结果的展示。

### Go 1.20.14 的实际配置规则

`http.DefaultTransport` 已设置 `ForceAttemptHTTP2: true`，HTTPS 请求可自动尝试协商 HTTP/2。新建自定义 `Transport` 时，如果配置了自定义 Dial 或 `TLSClientConfig`，默认的保守策略可能不自动启用 HTTP/2；希望继续尝试时，需要正确启用相应配置。[Go Transport 源码][go-transport]

`ForceAttemptHTTP2: true` 表示允许尝试，**不代表强制要求连接必须使用 HTTP/2**。对端不支持时，在可用条件下仍可能使用 HTTP/1.1；额外的禁用配置也可能影响结果。

普通 `http://` URL 在 Go 1.20 标准 `Transport` 中默认使用 HTTP/1.1，明文 HTTP/2 需要显式配置，不能仅设置这个开关就自动升级。

本地使用 Go 1.20.14 和 `httptest` 验证，测试服务启用了 HTTP/2，观察到以下结果：

| 客户端场景                                    | 构造出的 `req.Proto` | 实际 `resp.Proto` / 服务端 `r.Proto` |
| --------------------------------------------- | -------------------- | ------------------------------------ |
| 克隆 `DefaultTransport`                       | `HTTP/1.1`           | 都是 `HTTP/2.0`，ALPN 为 `h2`        |
| 自定义 TLS 配置，未启用 HTTP/2 自动尝试       | `HTTP/1.1`           | 都是 `HTTP/1.1`                      |
| 自定义 TLS 配置，开启 `ForceAttemptHTTP2`     | `HTTP/1.1`           | 都是 `HTTP/2.0`，ALPN 为 `h2`        |
| HTTP/1.1 Transport，手动把请求 Proto 改成 2.0 | `HTTP/2.0`           | 仍都是 `HTTP/1.1`                    |

这是本地测试环境的结果，用于说明字段与真实协议的区别，不是对生产服务的协议保证。Go `Request` 的源码注释明确说明：客户端请求中的 `Proto`、`ProtoMajor`、`ProtoMinor` 不用于决定发送协议。[Go Request 字段说明][go-request]

## 面试表达与常见追问

### 一分钟口述

> HTTP/2 保留了 HTTP 的核心语义，主要改变消息在连接上的传输方式。它通过二进制分帧和 Stream ID，让多个请求响应在同一 TCP 连接上交错传输，通过 HPACK 减少重复头部，并提供 Stream 和连接两级流控。HTTP/1.1 已经能复用连接、通过多连接并发，但管线化响应仍要求按序。HTTP/2 消除了这种 HTTP 消息层的顺序限制，仍然存在 TCP 丢包导致的队头阻塞。它的规范不强制 HTTPS，浏览器主要使用 TLS + ALPN；Server Push 也要注明主流浏览器支持已大幅退出。

### 高频追问

| 问题                                     | 回答要点                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| 长连接和多路复用有什么区别？             | 长连接让连接跨请求复用；多路复用让多个请求响应在同一连接中同时推进，帧可以交错发送 |
| HTTP/1.1 为什么不能像 HTTP/2 一样复用？  | 它可以复用连接，但没有 Stream ID 来区分交错的响应，管线化仍要求响应按序            |
| HTTP/2 是否完全没有队头阻塞？            | 消除的是 HTTP 响应顺序限制；TCP 有序交付仍会使同连接上的多个 Stream 等待丢失字节   |
| 一个请求慢，其他请求一定不受影响吗？     | 不必等它按序返回，但仍可能竞争带宽、连接窗口和业务资源                             |
| HTTP/2 一定比 HTTP/1.1 快吗？            | 不一定；收益与并发请求数、头部重复度、网络丢包、实现及配置有关                     |
| HPACK 和 gzip 有什么区别？               | HPACK 编码头部；gzip 常通过 Content-Encoding 压缩正文                              |
| HTTP/2 一定是 HTTPS 吗？                 | 规范不强制；浏览器通常只在 HTTPS 上使用，内网工具可显式配置明文 HTTP/2             |
| 设置 `req.Proto = "HTTP/2.0"` 能升级吗？ | Go 客户端不能靠它选择协议，要通过 Transport 配置和协商，并检查实际响应             |
| 浏览器显示 h2，后端也是 h2 吗？          | 不一定；网关可以终止 HTTP/2，再使用 HTTP/1.1 等协议访问后端                        |
| Server Push 等同于 WebSocket 推送吗？    | 不等同；它用于预先发送 HTTP 资源响应，并且浏览器支持已大幅退出                     |

## 参考资料

- [RFC 9113：HTTP/2 协议][http2]
- [RFC 9113：帧格式][http2-frames]、[多路复用][http2-streams]、[流控][http2-flow]
- [RFC 9113：字段规则][http2-fields]、[协议启动][http2-start]、[版本识别][http2-identification]
- [RFC 7541：HPACK][hpack]
- [Chrome：移除 HTTP/2 Server Push][push-removal]
- [Go 1.20.14：Transport 配置与协商][go-transport]
- [Go 1.20.14：Request 字段说明][go-request]
- [Go 1.20.14：HTTP/2 实现][go-http2]

[http2]: https://www.rfc-editor.org/rfc/rfc9113.html
[http2-frames]: https://www.rfc-editor.org/rfc/rfc9113.html#section-4.1
[http2-streams]: https://www.rfc-editor.org/rfc/rfc9113.html#section-5
[http2-flow]: https://www.rfc-editor.org/rfc/rfc9113.html#section-5.2
[http2-fields]: https://www.rfc-editor.org/rfc/rfc9113.html#section-8.2.2
[http2-start]: https://www.rfc-editor.org/rfc/rfc9113.html#section-3
[http2-identification]: https://www.rfc-editor.org/rfc/rfc9113.html#section-3.1
[hpack]: https://www.rfc-editor.org/rfc/rfc7541.html
[push-removal]: https://developer.chrome.com/blog/removing-push/
[go-transport]: https://github.com/golang/go/blob/go1.20.14/src/net/http/transport.go
[go-request]: https://github.com/golang/go/blob/go1.20.14/src/net/http/request.go#L129-L136
[go-http2]: https://github.com/golang/go/blob/go1.20.14/src/net/http/h2_bundle.go
