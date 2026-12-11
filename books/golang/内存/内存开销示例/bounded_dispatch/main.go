package main

import (
	"fmt"
	"sync"
	"sync/atomic"
)

func main() {
	const batches, limit, batchBytes = 32, 10, 1 << 20
	sem := make(chan struct{}, limit)
	var wg sync.WaitGroup
	var live, peak atomic.Int64
	var checksum atomic.Uint64

	for i := 0; i < batches; i++ {
		sem <- struct{}{} // 先等名额，再分配批次、创建 goroutine。
		data := make([]byte, batchBytes)
		for j := range data {
			data[j] = byte(i + 1)
		}
		current := live.Add(1)
		for old := peak.Load(); current > old; old = peak.Load() {
			if peak.CompareAndSwap(old, current) {
				break
			}
		}
		wg.Add(1)
		go func(data []byte) {
			defer wg.Done()
			defer func() {
				live.Add(-1)
				<-sem
			}()
			var sum uint64
			for _, b := range data {
				sum += uint64(b)
			}
			checksum.Add(sum)
		}(data)
	}
	wg.Wait()
	expected := uint64(batches*(batches+1)/2) * batchBytes
	if checksum.Load() != expected || peak.Load() > limit || live.Load() != 0 {
		panic("unexpected result")
	}
	fmt.Printf("processed=%d peak unfinished batches=%d limit=%d checksum=%d\n",
		batches, peak.Load(), limit, checksum.Load())
}
