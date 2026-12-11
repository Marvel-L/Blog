---
id: page_network_http_upgrade_0x01
title: HTTP/1.0 到 HTTP/1.1：主要升级与开发感知
order: 2
---

# HTTP/1.0 到 HTTP/1.1：主要升级与开发感知

## 总述：协议的升级主要体现在复用能力和语义完善

**HTTP/1.1 沿用了 HTTP/1.0 的请求响应模型和文本报文格式，主要完善了连接复用、主机标识、正文传输、缓存控制以及状态码等规则。**它没有让 TCP 突然获得一种新的“长连接能力”，而是改变了 HTTP 库何时关闭连接、如何识别报文结束，以及怎样复用连接的策略。

HTTP/1.0 已有请求头、响应头、状态码、错误说明和 `Content-Length`。不能把这些内容都写成 HTTP/1.1 才引入；也不能把“HTTP/1.0 默认关闭连接”理解成“出错时只能断开连接，无法返回错误码”。

从开发角度，可以先记住以下六项变化，再分别理解它们的实现和边界：

| 变化       | HTTP/1.0                                                | HTTP/1.1                         | 开发时的观察点                           |
| ---------- | ------------------------------------------------------- | -------------------------------- | ---------------------------------------- |
| 连接复用   | 默认非持久；可显式协商 Keep-Alive                       | 默认允许持久连接                 | 关闭语义、连接池、实际复用情况           |
| 主机标识   | 不强制要求 `Host`                                       | 要求提供 `Host`                  | 同一 IP 下按域名路由                     |
| 正文传输   | 已有 `Content-Length`；未知长度响应可通过关闭连接结束   | 增加标准的 chunked 分块传输      | `Transfer-Encoding`、流式读取            |
| 缓存与验证 | 已有 `Expires`、`Last-Modified`、`If-Modified-Since` 等 | 增加更细的缓存指令和实体标签校验 | `Cache-Control`、`ETag`、`If-None-Match` |
| 状态语义   | 已有 `400`、`404`、`500` 等                             | 标准化更多细分状态码             | 状态码、响应体、请求过程错误             |
| 管线化     | 没有标准管线化机制                                      | 允许不等待响应就连续发送请求     | 响应仍按序；实际支持有限                 |

![HTTP/1.1 六项主要变化概览](./http-upgrade-diagrams/01-overview.svg)

图中的变化是协议能力的概括。是否采用某项能力，仍取决于客户端、服务端、代理和实际配置。[HTTP 演进说明][http-evolution]

## 分述一：默认持久连接，减少重复建立 TCP 连接

### 升级了什么

HTTP/1.0 默认通常在一次请求响应结束后关闭连接。部分实现支持通过 `Connection: keep-alive` 显式协商持久连接，但还需要对端支持，并能明确识别正文结束。

HTTP/1.1 默认允许复用连接：一次响应完成后，双方可以保留同一条 TCP 连接，后续请求继续使用它。没有 `Connection: keep-alive` 头，也不代表连接不能复用；显式的 `Connection: close` 则表示本次消息结束后不继续保持连接。

![HTTP/1.0 与 HTTP/1.1 的默认连接策略](./http-upgrade-diagrams/02-connections.svg)

### 从哪里感知

这部分主要实现在两端 HTTP 库中，业务代码通常不用自己维护 TCP Socket：

- 客户端使用连接池保存空闲连接，下一次请求优先取出可复用连接。
- 服务端在同一连接上循环读取请求、执行 Handler、写出响应。
- 浏览器作为客户端时，由浏览器网络栈管理；Go 客户端由 `http.Transport` 管理，Go 服务端由 `http.Server` 管理。

以 Go 1.20.14 为例，`transfer.go` 的 `shouldClose` 区分 HTTP/1.0 和 HTTP/1.1 的关闭默认值；`server.go` 的连接处理循环判断是否继续读取下一次请求；`Transport.tryPutIdleConn` 将可复用连接放回池中。

实际是否复用，不能只根据 Header 推断。Go 可以在 `httptrace.ClientTrace.GotConn` 回调中读取 `GotConnInfo.Reused`。

### 需要注意的边界

持久连接不是永久缓存。空闲超时、容量限制、网络异常、对端关闭、服务发布等，都可能结束连接。Go 1.20.14 的 `DefaultTransport` 将空闲连接超时设置为 90 秒，这是空闲时间，不是连接的固定最长寿命。[Go 默认 Transport][go-transport]

`resp.Body.Close()` 与关闭 TCP 连接不是同一件事。正确读取并关闭响应体后，符合条件的连接可以继续复用；未读完正文或发生错误时，连接可能不能复用。

HTTP Keep-Alive 也不同于 TCP Keepalive：前者是 HTTP 连接复用语义，后者是 TCP 层的连接探测机制。

## 分述二：要求 Host，明确一次请求的目标主机

### 升级了什么

HTTP/1.0 不强制要求 `Host`。HTTP/1.1 要求请求提供 `Host`，让服务端知道客户端访问的是哪个主机，而不仅仅是哪个 IP 地址。

例如 `a.example.com` 和 `b.example.com` 都指向同一个 IP，且都请求 `/`。HTTP 服务可以根据 `Host` 将两个请求交给不同站点。

```http
GET / HTTP/1.1
Host: a.example.com
```

```http
GET / HTTP/1.1
Host: b.example.com
```

![同一 IP 根据 Host 路由到不同站点](./http-upgrade-diagrams/03-host.svg)

### 从哪里感知

浏览器可以在 Network 的请求头中看到 `Host`。在 Go 服务端，应通过 `r.Host` 读取；Go 会把入站的 `Host` 提取到专门字段，并从 `r.Header` 中删除。

```go
fmt.Println(r.Host)
```

Go 客户端需要覆盖发送的 Host 时，通常设置 `req.Host`；不能简单地把 `req.Header.Set("Host", "...")` 当成同样的行为。

### 需要注意的边界

**不能说 HTTP/1.0 完全不支持虚拟主机。**不同 IP 的虚拟主机、扩展 Host 头等实现方式都曾存在。HTTP/1.1 的改进是将 `Host` 作为必须遵守的协议要求，使基于名称的虚拟主机更加一致。

HTTPS 中的 SNI 属于 TLS 层，`Host` 属于 HTTP 请求层，它们可以共同参与站点选择，但不是同一个字段。

## 分述三：分块传输，让未知总长度的正文也能明确结束

### 升级了什么

HTTP/1.0 已有 `Content-Length`。如果响应提前知道正文长度，可以告诉客户端要读取多少字节；如果没有明确长度，某些响应只能通过连接关闭来表示正文结束。

HTTP/1.1 增加标准的 `Transfer-Encoding: chunked`：服务端可以边生成、边发送正文，每块带长度，最后用零长度块及结束部分表示正文结束。这样可以把“本条响应结束”和“TCP 连接关闭”分开。

下面是正文 `hello world` 的简化分块示例。块长度使用十六进制；这里的 `5` 和 `6` 在十六进制与十进制中相同：

```http
HTTP/1.1 200 OK
Content-Type: text/plain
Transfer-Encoding: chunked

5
hello
6
 world
0

```

实际 HTTP/1.x 报文使用 CRLF 换行，零长度块后还需要结束空行；如果有 Trailer，则在结束部分按协议发送。

![分块长度和零长度块如何标识正文结束](./http-upgrade-diagrams/04-chunked.svg)

### 从哪里感知

可以从网络报文中看到 `Transfer-Encoding: chunked`，也可以从 Go 的 `r.TransferEncoding` 或 `resp.TransferEncoding` 读取传输编码。

Go HTTP 库会自动处理分块。应用读取 `r.Body` 或 `resp.Body` 时，得到的是解码后的正文，通常不需要自己读取十六进制块长度。

### 需要注意的边界

chunked 是 HTTP/1.1 的传输编码；HTTP/2、HTTP/3 使用自身的帧和流结束机制，不使用同样的 chunked 编码。

流式发送不必然代表 chunked：已知长度的正文也可以流式读写。HTTP/1.1 的响应如果没有合法、明确的正文长度或分块边界，仍可能需要通过关闭连接结束。

## 分述四：更细的缓存控制，以及基于 ETag 的重新验证

### 升级了什么

HTTP/1.0 的缓存机制不只有 `Expires`：还包括 `Last-Modified`、`If-Modified-Since` 和 `304 Not Modified` 等。

HTTP/1.1 引入更细的 `Cache-Control` 指令，并使用 `ETag`、`If-None-Match` 等机制验证资源是否变化。缓存控制和条件验证需要分开理解：

| 字段或指令                  | 主要含义                                   |
| --------------------------- | ------------------------------------------ |
| `Expires`                   | 以绝对时间表达过期时间                     |
| `Cache-Control: max-age=60` | 设置响应的新鲜度寿命；计算还会考虑响应年龄 |
| `Cache-Control: no-cache`   | 可以存储，但复用前需要重新验证             |
| `Cache-Control: no-store`   | 不应存储这次交互的请求、响应内容           |
| `Cache-Control: private`    | 限制共享缓存，允许符合条件的私有缓存       |
| `ETag: "v1"`                | 表示资源版本或实体标识                     |
| `If-None-Match: "v1"`       | 请求服务端判断该实体标识是否仍匹配         |

首次获取资源时，服务端可以返回正文、缓存指令和 ETag。缓存需要验证时，客户端发送 `If-None-Match`；资源未变化则返回 `304`，客户端继续使用之前缓存的正文。[Cache-Control 说明][cache-control]

![首次获取资源与 ETag 条件验证](./http-upgrade-diagrams/05-cache.svg)

### 从哪里感知

开发工具中可以查看 `Cache-Control`、`ETag`、`If-None-Match` 以及 `304` 状态。Go 客户端可以这样读取：

```go
fmt.Println(resp.StatusCode)
fmt.Println(resp.Header.Get("Cache-Control"))
fmt.Println(resp.Header.Get("ETag"))
```

### 需要注意的边界

`no-cache` 不等于“不允许存储”，`no-store` 才是禁止存储的指令。缓存是否生效，还受请求方法、授权信息、响应状态以及缓存实现等条件影响。

浏览器会按 HTTP 缓存规则处理符合条件的资源；Go 的标准 `http.Client` 不会仅因为响应带有 `Cache-Control` 就自动建立一个浏览器式响应缓存，需要应用或专门的缓存组件实现。

## 分述五：扩展状态码，但错误响应与连接关闭仍是两个判断

### 升级了什么

HTTP/1.0 已有 `400`、`401`、`403`、`404`、`500`、`502` 等状态码，也能通过原因短语及响应体表达错误。

HTTP/1.1 标准化了更多细分场景，例如：

- `405`：该资源不允许使用请求中的方法。
- `409`：请求与资源当前状态冲突。
- `413`：请求内容过大。

因此不能写成“HTTP/1.0 出错时只能关闭连接，HTTP/1.1 才能返回错误码和说明”。[HTTP/1.0 状态码定义][http10-status]；当前状态码语义可查阅 [RFC 9110][http-semantics]。

![返回错误状态与决定是否关闭连接](./http-upgrade-diagrams/06-errors.svg)

### 从哪里感知

错误码在响应状态行中，错误细节可以放在响应体。两版协议都可以返回这样的内容：

```http
HTTP/1.0 404 Not Found
Content-Type: text/plain
Content-Length: 9

not found
```

在 Go 中，收到完整的 `404` 或 `500` 响应时，`client.Do` 通常仍返回 `err == nil`，需要检查 `resp.StatusCode`。网络、TLS、请求超时等过程失败，则通过 `err` 表达；响应体读取过程还可能发生后续错误。

### 需要注意的边界

HTTP/1.0 默认关闭连接，与状态码是否成功不是同一判断。HTTP/1.1 返回 `404` 后，在报文完整、没有关闭要求且连接正常的情况下，仍可以继续复用。

如果报文无法正确解析、正文传输中断或双方要求关闭，HTTP/1.1 同样可能关闭连接。它不要求“所有错误都必须保留连接”。

## 分述六：管线化允许连续发请求，但响应仍需按序返回

### 升级了什么

HTTP/1.1 管线化允许客户端在同一连接上发送请求 A 后，不等待响应 A，就继续发送请求 B。

这改变的是请求发送时机。响应仍必须按请求顺序返回，因此响应 A 很慢时，响应 B 仍可能被阻塞，不能把管线化等同于 HTTP/2 的多路复用。

![HTTP/1.1 逐次请求与管线化的消息顺序](./http-upgrade-diagrams/07-pipelining.svg)

### 从哪里感知

管线化没有专门的 Header，需要从客户端实现或通信过程观察。不能仅因为一条连接承载多个请求，就判断已经启用管线化；顺序请求同样可以复用连接。

### 需要注意的边界

HTTP/1.1 管线化在实践中使用有限，现代浏览器通常不启用。Go 1.20.14 标准服务端也没有把该能力实现为同连接上的多个业务请求并发执行。[Go 服务端连接处理][go-server]

面试时可以介绍其协议能力，但不要把它表述为 HTTP/1.1 默认获得了 HTTP/2 式并发多路复用。

## 开发中如何观察：报文、解析字段和真实连接分别看

协议版本位于请求行或响应状态行，不在普通 Header 中。浏览器可以通过 Network 的 Headers 查看报文字段，通过 Protocol 列查看实际协议版本。

在 Go 服务端可以读取以下信息：

```go
func inspectRequest(w http.ResponseWriter, r *http.Request) {
    fmt.Println("协议版本:", r.Proto)
    fmt.Println("目标主机:", r.Host)
    fmt.Println("内容类型:", r.Header.Get("Content-Type"))
    fmt.Println("正文长度:", r.ContentLength)
    fmt.Println("传输编码:", r.TransferEncoding)
    fmt.Println("连接关闭语义:", r.Close)
    w.WriteHeader(http.StatusNoContent)
}
```

其中有三个重要区别：

1. `Host` 等协议字段可能被提取到专门字段，不能假设 `r.Header` 保留所有原始头。
2. 客户端构造出的 `req.Proto` 不代表实际传输版本；Go 客户端应看 `resp.Proto`，服务端看入站 `r.Proto`。
3. `r.Close`、`resp.Close` 和 `Connection` 表达关闭语义，实际是否复用仍取决于报文完整性、超时和连接池策略；可以用 `httptrace` 的 `GotConnInfo.Reused` 观察。

Go 源码核对入口：

| 文件或函数                                                  | 对应内容                             |
| ----------------------------------------------------------- | ------------------------------------ |
| `net/http/transfer.go: shouldClose`                         | HTTP/1.0 与 HTTP/1.1 的默认关闭规则  |
| `net/http/server.go: conn.serve`、`shouldReuseConnection`   | 服务端处理完响应后是否继续读取请求   |
| `net/http/transport.go: tryPutIdleConn`、`queueForIdleConn` | 客户端空闲连接保存与复用             |
| `net/http/request.go: Request` 字段注释                     | `Proto`、`Host`、`Header` 等字段含义 |

## 面试表达

> HTTP/1.1 沿用了 HTTP/1.0 的请求响应模型，主要改进是默认持久连接、强制 Host、分块传输、更细的缓存与条件验证，以及扩展状态语义和管线化。开发时可以从协议版本、Header、正文传输方式和连接复用情况感知这些变化。HTTP/1.0 本来就有状态码和错误说明，HTTP/1.1 的长连接也不是永久不关闭；管线化仍要求响应按序，不能等同于 HTTP/2 多路复用。

## 参考资料

- [MDN：HTTP 的演进][http-evolution]
- [MDN：HTTP/1.x 的连接管理][connection-management]
- [MDN：Cache-Control][cache-control]
- [RFC 1945：HTTP/1.0 状态码与原因短语][http10-status]
- [RFC 9110：HTTP 语义与状态码][http-semantics]
- [RFC 9112：HTTP/1.1 报文与连接规则][http11]
- [Go 1.20.14：默认 Transport 与连接池][go-transport]
- [Go 1.20.14：服务端连接处理][go-server]

[http-evolution]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Evolution_of_HTTP
[connection-management]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Connection_management_in_HTTP_1.x
[cache-control]: https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Reference/Headers/Cache-Control
[http10-status]: https://www.rfc-editor.org/rfc/rfc1945#section-6.1.1
[http-semantics]: https://www.rfc-editor.org/rfc/rfc9110
[http11]: https://www.rfc-editor.org/rfc/rfc9112
[go-transport]: https://github.com/golang/go/blob/go1.20.14/src/net/http/transport.go
[go-server]: https://github.com/golang/go/blob/go1.20.14/src/net/http/server.go#L1987-L2035
