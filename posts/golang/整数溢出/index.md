---
id: go-integer-overflow-byte-int-0x01
title: Go 整数溢出：byte 减法为什么得到 255，int 会不会溢出
excerpt: 从相邻字母消除题出发，理解 byte 减法的回绕、类型转换顺序、竞赛中的简化写法，以及 int 溢出和绝对值的边界。
category: Golang
tags:
  - Go
  - byte
  - 整数溢出
  - 算法
author: Marvel-L
rank: 白银
featured: false
series: false
draft: false
---

# Go 整数溢出：byte 减法与 int 边界

`byte` 是 `uint8` 的别名，只能表示 `0～255`。两个 `byte` 变量相减，结果仍然是 `byte`，数学上的 `-1` 会回绕成 `255`。

`int` 可以表示负数，所以 `97 - 98` 得到正常的 `-1`。但 `int` 同样有范围，越过最大值或最小值时也会溢出；Go 对这种整数运算的溢出行为有明确规定，不会因为溢出触发 panic。

## 1. 减法在进入 abs 之前已经完成

一道字符串题要求：遇到相邻字母就消除，`'a'` 和 `'z'` 也视为相邻。用栈处理时，判断逻辑写成了：

```go
top := skt[len(skt)-1]
if abs(top-s[i]) == 1 ||
	(top == 'z' && s[i] == 'a') ||
	(top == 'a' && s[i] == 'z') {
	skt = skt[:len(skt)-1]
	continue
}
```

对应的绝对值函数是：

```go
func abs(x byte) byte {
	if x < 0 {
		return -x
	}
	return x
}
```

处理 `"abc"` 中的 `'b'` 时，栈顶是 `'a'`：

| 表达式 | 数值 | 类型 |
| --- | --- | --- |
| `top` | `97` | `byte` |
| `s[i]` | `98` | `byte` |
| `top - s[i]` | `255` | `byte` |
| 传入 `abs` 的参数 | `255` | `byte` |

实际计算的是 `97 - 98`。即使调试时先看到当前字符 `98`、再看到栈顶 `97`，减法顺序也由表达式 `top - s[i]` 决定。

函数调用先计算实参，再进入函数体。`abs` 收到的已经是 `255`，而它的参数是无符号类型，`x < 0` 永远不成立。

最小复现程序：

```go
package main

import "fmt"

func main() {
	top, cur := byte('a'), byte('b')
	d := top - cur

	fmt.Printf("%T %d\n", d, d) // uint8 255
	fmt.Println(d < 0)          // false
}
```

这里不会自动把 `byte` 运算提升为 `int`。Go 的算术运算结果类型遵循操作数类型，具体规则见 [Arithmetic operators](https://go.dev/ref/spec#Arithmetic_operators)。

## 2. byte 为什么从 -1 回绕到 255

根据 [Numeric types](https://go.dev/ref/spec#Numeric_types)，`byte` 就是无符号 8 位整数 `uint8`。8 位可以表示 `256` 种值，无符号解释对应 `0～255`。

根据 [Integer overflow](https://go.dev/ref/spec#Integer_overflow)，无符号整数的加、减、乘和左移按 `2^n` 取模，`n` 是类型的位宽。对 `byte` 来说，模数就是 `256`：

```text
数学差值：97 - 98 = -1
byte 结果：与 -1 模 256 同余的非负数 = 255

数学差值：97 - 122 = -25
byte 结果：与 -25 模 256 同余的非负数 = 231
```

这里的“模”是数学上的模运算。Go 的 `%` 是余数运算，`-1 % 256` 本身等于 `-1`；不要把上面的解释写成 `-1 % 256 == 255`。

```mermaid
flowchart LR
    A["栈顶 a：byte 97"] --> C["byte 减法：97 - 98"]
    B["当前 b：byte 98"] --> C
    C --> D["按模 256 运算：255"]
    D --> E["abs 收到 255"]
```

对于分别保存 `'a'`、`'b'` 的两个 `byte` 变量，`b - a` 得到 `1`，`a - b` 得到 `255`。原来的 `abs(byte)` 因此无法统一处理这两个方向。

## 3. 通用修复：先转成 int，再相减

把判断改成：

```go
if abs(int(top)-int(s[i])) == 1 ||
	(top == 'z' && s[i] == 'a') ||
	(top == 'a' && s[i] == 'z') {
	skt = skt[:len(skt)-1]
	continue
}
```

同时让 `abs` 接收并返回 `int`：

```go
func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
```

转换顺序决定了结果：

```go
int(top) - int(s[i]) // 先转换，再减法：97 - 98 = -1
int(top - s[i])      // 先做 byte 减法，再转换：255
```

把运算结果转成 `int`，只会把已有的 `255` 转成 `int(255)`，无法恢复之前越界的数学差值。

两个 `byte` 先转成 `int` 再相减，差值范围只有 `-255～255`，在 32 位和 64 位 `int` 上都安全。这里的 `abs` 可以正确处理这个范围。

## 4. 竞赛写法：直接判断 byte 差值

如果题目保证输入只有小写英文字母，可以利用 `byte` 的回绕，省掉两次类型转换和 `abs`：

```go
d := top - s[i]
if d == 1 || d == 255 || d == 25 || d == 231 {
	skt = skt[:len(skt)-1]
	continue
}
```

四个数分别对应：

| 数学差值 | byte 差值 | 含义 |
| --- | --- | --- |
| `+1` | `1` | 普通相邻字母 |
| `-1` | `255` | 普通相邻字母，反方向 |
| `+25` | `25` | `'z' - 'a'` |
| `-25` | `231` | `'a' - 'z'` |

小写字母的数学差值范围只有 `-25～25`，相差 `25` 的组合只有 `'a'` 和 `'z'`，因此这四种判断完整覆盖了题目的相邻关系。这个写法依赖输入范围；通用字符处理需要重新确定相邻规则。

完整实现：

```go
func resultingString(s string) string {
	skt := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		if len(skt) > 0 {
			d := skt[len(skt)-1] - s[i]
			if d == 1 || d == 255 || d == 25 || d == 231 {
				skt = skt[:len(skt)-1]
				continue
			}
		}
		skt = append(skt, s[i])
	}
	return string(skt)
}
```

每个字符最多入栈、出栈各一次，时间复杂度为 `O(n)`，额外空间复杂度为 `O(n)`。

| 输入 | 消除过程 | 返回值 |
| --- | --- | --- |
| `"abc"` | 消除 `"ab"`，剩下 `"c"` | `"c"` |
| `"adcz"` | 先消除 `"dc"`，再消除 `"az"` | `""` |
| `"azb"` | 消除 `"az"`，剩下 `"b"` | `"b"` |

如果不想记 `255` 和 `231`，也可以直接判断两个方向，把原来的 `abs(...) == 1` 换成：

```go
top+1 == s[i] || s[i]+1 == top
```

再保留原来的 `'a'`、`'z'` 判断。小写字母最大是 `122`，加一不会超过 `byte` 范围。

## 5. int 也会溢出，但可以正常表示 -1

`int` 是有符号整数，能表示负数。它的位宽由实现决定，为 32 位或 64 位，可以用 `strconv.IntSize` 查看当前位宽。

| 类型 | 位宽 | 范围 |
| --- | --- | --- |
| `byte` / `uint8` | 8 位 | `0～255` |
| `int8` | 8 位 | `-128～127` |
| `int`，32 位实现 | 32 位 | `-2147483648～2147483647` |
| `int`，64 位实现 | 64 位 | `-9223372036854775808～9223372036854775807` |

这些范围来自 [Numeric types](https://go.dev/ref/spec#Numeric_types)。有符号 `n` 位整数的范围是 `-2^(n-1)～2^(n-1)-1`，负数一侧比正数一侧多一个值。

用 `int8` 更容易观察溢出：

```go
package main

import "fmt"

func main() {
	var a int8 = 127
	a++
	fmt.Println(a) // -128

	var b int8 = -128
	b--
	fmt.Println(b) // 127
}
```

最大值加一回绕到最小值，最小值减一回绕到最大值。`int` 的加减越界同样如此，只是边界大得多。

下面的程序不依赖 `int` 固定为 64 位：

```go
package main

import (
	"fmt"
	"strconv"
)

func main() {
	maxInt := int(^uint(0) >> 1)
	minInt := -maxInt - 1

	fmt.Println(strconv.IntSize)
	fmt.Println(maxInt + 1)
	fmt.Println(minInt - 1)
}
```

在 64 位 `int` 环境中输出：

```text
64
-9223372036854775808
9223372036854775807
```

Go 规范允许有符号整数运算溢出，并确定其结果。因此不能假设 `x + 1` 一定大于 `x`，也不能依靠 panic 来发现溢出。

### 最小负整数的绝对值也会溢出

前面的 `abs(int)` 适用于字节差值，但不能保证任意 `int` 输入都返回非负值。

以 `int8` 为例，`-128` 的数学绝对值是 `128`，超出了它的最大值 `127`：

```go
var x int8 = -128
fmt.Println(-x) // -128
```

`int` 的最小值也有相同问题：

```go
minInt := -int(^uint(0)>>1) - 1
fmt.Println(abs(minInt) == minInt) // true
```

如果输入可能覆盖整个 `int` 范围，需要单独处理最小值，或者用能够承载结果的其他表示方式。单纯把 `byte` 改成 `int`，只是扩大范围，不会让整数变成无限精度。

## 6. 常量越界会在编译时被拒绝

上面的回绕示例都通过变量做运算。常量表达式在编译期求值，不能把超出范围的常量放进目标整数类型。

下面两行都无法编译：

```go
const x byte = 97 - 98 // -1 无法用 byte 表示
const y int8 = 127 + 1 // 128 无法用 int8 表示
```

如果先放入变量再计算，就会按变量的类型执行运算：

```go
var a byte = 97
var b byte = 98
fmt.Println(a - b) // 255
```

只写没有显式类型的常量表达式，则可以得到正常的负数常量：

```go
const d = 97 - 98 // 无类型整数常量 -1
```

因此，“`97 - 98` 得到多少”还要看参与运算的是常量，还是已经确定类型的变量。相关规定见 [Constant expressions](https://go.dev/ref/spec#Constant_expressions)。

## 7. 示例验证与参考

文中关键示例使用 Go 1.20.14、macOS arm64 验证，当前 `int` 为 64 位。验证覆盖了 `byte` 减法、转换前后顺序、`int8` 和 `int` 边界、最小负数取绝对值、越界常量编译失败，以及完整字符串实现。

竞赛判断还逐一核对了全部 `26 × 26 = 676` 种小写字母组合，与“数学差值绝对值为 `1` 或 `25`”的判断一致。

- [Go 规范：Numeric types](https://go.dev/ref/spec#Numeric_types)
- [Go 规范：Arithmetic operators](https://go.dev/ref/spec#Arithmetic_operators)
- [Go 规范：Integer overflow](https://go.dev/ref/spec#Integer_overflow)
- [Go 规范：Constant expressions](https://go.dev/ref/spec#Constant_expressions)
