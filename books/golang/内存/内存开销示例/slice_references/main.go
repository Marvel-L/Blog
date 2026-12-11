package main

import (
	"fmt"
	"runtime"
	"runtime/debug"
	"time"
)

type Event struct {
	Payload []byte
}

var cache []Event // 全局引用保证底层数组可达，便于稳定观察。

func snapshot(label string) {
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	runtime.GC()
	wall := time.Since(start)
	runtime.ReadMemStats(&after)
	fmt.Printf("%s: HeapAlloc=%.2f MiB HeapReleased=%.2f MiB GC wall=%s STW=%s\n",
		label, float64(after.HeapAlloc)/(1<<20), float64(after.HeapReleased)/(1<<20),
		wall, time.Duration(after.PauseTotalNs-before.PauseTotalNs))
}

func main() {
	snapshot("baseline")
	cache = make([]Event, 8)
	for i := range cache {
		cache[i].Payload = make([]byte, 1<<20)
		for j := range cache[i].Payload {
			cache[i].Payload[j] = 1
		}
	}
	snapshot("allocated")
	var sum int
	for _, event := range cache {
		sum += int(event.Payload[0])
	}
	fmt.Println("processed:", sum)
	snapshot("processed but referenced")
	cache = cache[:0]
	snapshot("resliced to len=0")
	clear(cache[:cap(cache)]) // Go 1.21+；清除槽位里的 Payload 引用。
	snapshot("cleared elements")
	cache = nil
	snapshot("dropped array reference")
	debug.FreeOSMemory() // 仅用于实验：强制 GC 后尝试归还空闲内存给 OS。
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	fmt.Printf("after FreeOSMemory: HeapAlloc=%.2f MiB HeapReleased=%.2f MiB\n",
		float64(m.HeapAlloc)/(1<<20), float64(m.HeapReleased)/(1<<20))
}
