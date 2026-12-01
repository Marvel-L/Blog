---
id: heap-stl-0x01
title: 堆 STL
---

# container/heap

官方定义 : 需要一个 sort.Interface 和两个方法 Push 和 Pop

1. 我们 Heap 本质还是一个 array ，因此还是使用 `[]` 来表示

2. 对于 Len 我们可以知道 就是 `len([])`

3. 对于 Less 无非就是 `[i] > [j]`

4. Swap 则是 `[i], [j] = [j], [i]`

对于 Push 和 Pop

1. Push 是将元素加入到堆中 , 即我们需要 append([], x)

2. Pop 是将堆顶元素弹出 , 即我们需要 `x := [len([]) - 1] , [] = [:len([]) - 1]` 的形式

```go
type Interface interface {
    Len() int

    Less(i, j int) bool

    Swap(i, j int)
}

type Interface interface {
	sort.Interface
	Push(x any) // add x as element Len()
	Pop() any   // remove and return element Len() - 1.
}

func Init(h Interface) {
	// heapify
	n := h.Len()
	for i := n/2 - 1; i >= 0; i-- {
		down(h, i, n)
	}
}

func Push(h Interface, x any) {
	h.Push(x)
	up(h, h.Len()-1)
}

func Pop(h Interface) any {
	n := h.Len() - 1
	h.Swap(0, n)
	down(h, 0, n)
	return h.Pop()
}
```

## 一个例子

```go
type Heap struct {
	Val [][2]int
}

func (h *Heap) Len() int {
	return len(h.Val)
}

func (h *Heap) Less(i, j int) bool {
	return h.Val[i][1] > h.Val[j][1]
}
func (h *Heap) Swap(i, j int) {
	h.Val[i], h.Val[j] = h.Val[j], h.Val[i]
}

func (h *Heap) Push(x any) {
	h.Val = append(h.Val, x.([2]int))
}
func (h *Heap) Pop() any {
	x := h.Val[len(h.Val)-1]
	h.Val = h.Val[:len(h.Val)-1]
	return x
}
```
