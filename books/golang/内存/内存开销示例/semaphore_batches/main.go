package main

import (
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
)

func main() {
	const batches, limit, batchBytes = 32, 10, 1 << 20
	sem := make(chan struct{}, limit)
	ready := make(chan struct{}, batches)
	var wg sync.WaitGroup
	var checksum atomic.Uint64
	for i := 0; i < limit; i++ {
		sem <- struct{}{} // 人为占满名额，确保所有 handler 都尚未执行。
	}
	runtime.GC()
	var before, blocked, after runtime.MemStats
	runtime.ReadMemStats(&before)

	for i := 0; i < batches; i++ {
		data := make([]byte, batchBytes)
		for j := range data {
			data[j] = byte(i + 1)
		}
		wg.Add(1)
		go func(data []byte) {
			defer wg.Done()
			ready <- struct{}{}
			sem <- struct{}{} // 在这里等待，但后续仍需要 data。
			defer func() { <-sem }()
			var sum uint64
			for _, b := range data {
				sum += uint64(b)
			}
			checksum.Add(sum)
		}(data)
	}
	for i := 0; i < batches; i++ {
		<-ready
	}
	runtime.GC()
	runtime.ReadMemStats(&blocked)
	fmt.Printf("waiting=%d handler not started; HeapAlloc delta=%.2f MiB\n",
		batches, float64(int64(blocked.HeapAlloc)-int64(before.HeapAlloc))/(1<<20))

	for i := 0; i < limit; i++ {
		<-sem // 释放人为占用的名额。
	}
	wg.Wait()
	expected := uint64(batches*(batches+1)/2) * batchBytes
	if checksum.Load() != expected {
		panic("unexpected checksum")
	}
	runtime.GC()
	runtime.ReadMemStats(&after)
	fmt.Printf("processed checksum=%d; HeapAlloc delta after GC=%.2f MiB\n",
		checksum.Load(), float64(int64(after.HeapAlloc)-int64(before.HeapAlloc))/(1<<20))
}
