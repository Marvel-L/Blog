package main

import (
	"fmt"
	"runtime"
	"sync"
	"time"
)

func main() {
	const n = 10000
	fmt.Printf("Go=%s OS=%s ARCH=%s GOMAXPROCS=%d\n",
		runtime.Version(), runtime.GOOS, runtime.GOARCH, runtime.GOMAXPROCS(0))
	ready := make(chan struct{}, n)
	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(n)

	runtime.GC()
	var before, blocked, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	for i := 0; i < n; i++ {
		go func() {
			defer wg.Done()
			ready <- struct{}{}
			<-stop
		}()
	}
	for i := 0; i < n; i++ {
		<-ready
	}
	elapsed := time.Since(start) // 包含创建、调度和 ready 同步，并非纯 newproc 耗时。
	runtime.GC()
	runtime.ReadMemStats(&blocked)
	fmt.Printf("goroutines=%d create+schedule=%s average=%s\n",
		n, elapsed, elapsed/n)
	fmt.Printf("blocked: StackInuse delta=%.2f MiB HeapAlloc delta=%.2f MiB\n",
		float64(int64(blocked.StackInuse)-int64(before.StackInuse))/(1<<20),
		float64(int64(blocked.HeapAlloc)-int64(before.HeapAlloc))/(1<<20))

	close(stop)
	wg.Wait()
	start = time.Now()
	runtime.GC()
	gcWall := time.Since(start)
	runtime.ReadMemStats(&after)
	fmt.Printf("after exit+GC: StackInuse=%.2f MiB HeapAlloc=%.2f MiB\n",
		float64(after.StackInuse)/(1<<20), float64(after.HeapAlloc)/(1<<20))
	fmt.Printf("GC wall=%s STW delta=%s\n",
		gcWall, time.Duration(after.PauseTotalNs-blocked.PauseTotalNs))
}
