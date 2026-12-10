---
id: error_group_0x01
title: ErrorGroup
order: 1
---

# 设计

cancel : 如果出现错误需要通过 取消函数来取消其他任务，并且记录错误

wg: 并发控制，等待所有任务完成

sem : 信号量、用于控制并发数

errOnce : 只记录一个错误

err : 记录对应的错误 并返回

```go
type Group struct {
	cancel func(error)

	wg sync.WaitGroup

	sem chan token

	errOnce sync.Once
	err     error
}
```

## Wait

1. 调用 wg.Wait 等待所有任务执行完毕
2. 如果存在取消函数，则调用取消函数并传入错误
3. 返回错误

```go
func (g *Group) Wait() error {
	g.wg.Wait()
	if g.cancel != nil {
		g.cancel(g.err)
	}
	return g.err
}
```

## Channel

1. 通过 Set-Limit 控制最大并发量
2. 创建固定大小的 Channel

```go
func (g *Group) SetLimit(n int) {
	if n < 0 {
		g.sem = nil
		return
	}
	if active := len(g.sem); active != 0 {
		panic(fmt.Errorf("errgroup: modify limit while %v goroutines in the group are still active", active))
	}
	g.sem = make(chan token, n)
}
```

## done

1. 会尝试从 channel 中读取数据，如果可以读取则表示有空闲 slot，否则会阻塞

2. 调用 wg.Done() 表示当前任务完成

```go
func (g *Group) done() {
	if g.sem != nil {
		<-g.sem
	}
	g.wg.Done()
}
```

## Go

1. 会尝试写入 当前的 channel 如果可以写入则写入，否则会阻塞

2. 如果可以写入 则执行 Add(1) 并发一个任务，如果出现错误，会调用 cancel 会函数

```go
func (g *Group) Go(f func() error) {
	if g.sem != nil {
		g.sem <- token{}
	}

	g.wg.Add(1)
	go func() {
		defer g.done()


		if err := f(); err != nil {
			g.errOnce.Do(func() {
				g.err = err
				if g.cancel != nil {
					g.cancel(g.err)
				}
			})
		}
	}()
}
```
