---
id: partition-equal-subset-sum-0x01
title: 416 分割等和子集
excerpt: 分割等和子集
category: 算法
tags:
  - 算法打卡日常
  - 记忆化搜索
author: Marvel-L
rank: 白银
series: false
draft: false
tbd: false
coverImage: /posts-img/算法/小林_冲刺weekly/leetcode.png
---

# 416. 分割等和子集

[题目链接](https://leetcode.cn/problems/partition-equal-subset-sum/description/)

给定一个只包含正整数的数组 `nums`，判断能否把它分成两个子集，使两个子集的元素和相等。

```text
1 <= nums.length <= 200
1 <= nums[i] <= 100
```

例如 `[1, 5, 11, 5]` 可以分成 `[11]` 和 `[1, 5, 5]`，返回 `true`。

## 思路：找到总和一半的子集

设数组总和为 `total`：

1. 如果 `total` 是奇数，无法等分，直接返回 `false`。
2. 如果 `total` 是偶数，令 `target = total / 2`。
3. 只需要判断能否选出一个和为 `target` 的子集，剩余元素的和自然也是 `target`。

这里每个元素最多使用一次，不要求选出的元素连续。

## 原始 DFS：枚举下一个选哪个元素

定义 `dfs(index, sum)`：

- `index`：下一次最早可以选择的下标。
- `sum`：当前已经选出的元素之和。
- 返回值：能否从 `nums[index:]` 中继续选择元素，把 `sum` 补到 `target`。

使用 `for` 枚举下一个选择的元素：

```go
func canPartition(nums []int) bool {
    if len(nums) == 1 {
        return false
    }

    total := 0
    for _, v := range nums {
        total += v
    }
    if total%2 != 0 {
        return false
    }
    target := total / 2

    var dfs func(int, int) bool
    dfs = func(index, sum int) bool {
        if sum == target {
            return true
        }
        if sum > target {
            return false
        }

        for i := index; i < len(nums); i++ {
            if dfs(i+1, sum+nums[i]) {
                return true
            }
        }
        return false
    }

    return dfs(0, 0)
}
```

两个关键点：

- `dfs(i+1, ...)` 保证下标严格递增，已经选过的元素不会再次被选择。
- 题目中的元素都是正数，所以 `sum > target` 后继续选择只会让和更大，可以直接剪枝。

### 为什么时间复杂度是 2^n，而不是 n!

第一层确实有 `n = len(nums)` 个分支，但这些分支下面的可选数量不同。

忽略剪枝和提前返回时：

```text
第一步选 nums[0]：后面还有 n-1 个元素
第一步选 nums[1]：后面还有 n-2 个元素
……
第一步选 nums[n-1]：后面还有 0 个元素
```

并不是所有分支下面都有 `n-1` 个选择，不能直接计算 `n × (n-1) × ... × 1`。

拿 `nums = [1, 2, 5]` 来看，`target = 4`，所有分支都找不到答案：

| 第一层选择 | 后续可以选择 | 该分支包含的子集                   | 调用次数 |
| ---------- | ------------ | ---------------------------------- | -------- |
| `1`        | `2、5`       | `[1]`、`[1,2]`、`[1,2,5]`、`[1,5]` | 4        |
| `2`        | `5`          | `[2]`、`[2,5]`                     | 2        |
| `5`        | 无           | `[5]`                              | 1        |

加上根调用对应的空子集：

```text
总调用数 = 1 + 4 + 2 + 1 = 8 = 2³
```

一般情况下，每个下标都有“进入子集”和“不进入子集”两种可能，`n` 个下标共有 `2^n` 个组合。下标严格递增，每个下标组合最多访问一次。

即使两个元素的值相同，不同下标仍然对应不同的选择。

`n!` 计算的是把全部元素按不同顺序排列的数量，例如 `[1,2,5]` 和 `[2,1,5]` 会算成两种排列；当前代码不会回头选择，所以只产生前者。

这里的 `100` 是元素值的上限，不决定递归分支数量。第一层最多有 `200` 个分支，递归深度最多为 `n`。

### 剪枝为什么没有消除最坏情况下的指数复杂度

剪枝和找到答案后提前返回，会减少具体输入下的调用次数，但最坏情况下仍会访问指数数量的子集。

例如有 `199` 个元素，全部为 `2`：

```text
total = 398
target = 199
```

任何子集的和都是偶数，无法凑出奇数 `199`，所以不会提前找到答案。代码会访问所有大小不超过 `100` 的下标子集；大小为 `100` 时和为 `200`，进入调用后才被剪枝。这些子集超过全部子集的一半，调用数量仍是指数级。

因此，原始 DFS 的最坏时间复杂度是 **`O(2^n)`**，递归栈空间是 **`O(n)`**。

这里不需要再额外乘一个 `n`：每次 `for` 迭代对应一条递归边，已经计入整棵子集树的调用数量。

## 记忆化搜索：相同状态只展开一次

不同的选择路径可能到达相同的 `(index, sum)`。

例如 `nums = [1, 2, 3, 7, 21]`，`target = 17`：

```mermaid
flowchart TD
    A["选 1、2，跳过 3"] --> C["dfs(3, 3)<br/>剩余元素 [7, 21]"]
    B["跳过 1、2，选 3"] --> C
    C --> D["还需要凑 14<br/>结果为 false，可以缓存"]
```

两条路径已经选出的元素不同，但当前和相同、剩余可选元素相同，所以后续搜索结果相同。

对于 `for` 版本，路径 `[1,2]` 从 `dfs(2,3)` 的循环中跳过下标 `2`，直接尝试后面的元素；路径 `[3]` 会到达 `dfs(3,3)`。它们随后也会产生重复状态，例如 `dfs(4,10)`。上图展示的是“选 / 跳过”版本中两个路径直接汇合的状态。

缓存必须同时包含 `index` 和 `sum`。只有 `sum` 相同，而剩余可选元素不同，搜索结果可能不同。

### 只缓存失败状态

可以用结构体作为 map 的 key：

```go
type entry struct {
    index int
    sum   int
}
```

本题找到任意一个成功分支，就会一路返回 `true`，结束整个搜索。因此可以只记录失败状态：

```text
mp[key] == true：这个状态已经搜索过，而且无法凑出 target
mp[key] == false：没有记录过失败，需要继续搜索
```

**这里 map 中的 `true` 是“已确认失败”的标记，不是 DFS 的返回值。**

如果要同时缓存成功和失败，就需要区分“没计算过”和“计算结果为 false”。例如二维 `int8` 数组可以用 `0` 表示未计算、`1` 表示成功、`-1` 表示失败；map 也可以通过 `value, ok := memo[key]` 判断是否已计算。

### for 版本的记忆化实现

```go
type entry struct {
    index int
    sum   int
}

func canPartition(nums []int) bool {
    if len(nums) == 1 {
        return false
    }

    total := 0
    for _, v := range nums {
        total += v
    }
    if total%2 != 0 {
        return false
    }
    target := total / 2
    mp := make(map[entry]bool)

    var dfs func(int, int) bool
    dfs = func(index, sum int) bool {
        if sum == target {
            return true
        }
        if sum > target {
            return false
        }

        key := entry{index, sum}
        if mp[key] {
            return false
        }

        for i := index; i < len(nums); i++ {
            if dfs(i+1, sum+nums[i]) {
                return true
            }
        }

        // 所有分支都失败后，才记录当前状态失败
        mp[key] = true
        return false
    }

    return dfs(0, 0)
}
```

### 失败标记应该写在哪里

不要在某个子分支失败后，就立即把当前状态标记成失败：

```go
for i := index; i < len(nums); i++ {
    if dfs(i+1, sum+nums[i]) {
        return true
    }
    mp[entry{index, sum}] = true // 应删除循环内的这行
}
```

一个子分支失败，其他分支仍可能成功。只有循环结束、所有分支都失败，才能准确记录当前状态的结果。

在当前串行执行、下标严格递增的 DFS 中，循环内提前标记不会导致最终答案错判：当前状态展开期间，子递归不会再次进入相同 `index` 的状态；一旦某个分支成功，又会一路返回并结束搜索。但提前标记不能准确表达当前状态的结果，而且会重复写 map，应该只保留循环结束后的标记。

## 优化转移：选当前元素，或者跳过当前元素

保留 `(index, sum)` 这个状态，每次只决定是否选择 `nums[index]`：

```text
选择当前元素：dfs(index+1, sum+nums[index])
跳过当前元素：dfs(index+1, sum)
```

跳过只表示不选当前元素，后面的元素仍由下一个状态继续处理。

```go
type entry struct {
    index int
    sum   int
}

func canPartition(nums []int) bool {
    if len(nums) == 1 {
        return false
    }

    total := 0
    for _, v := range nums {
        total += v
    }
    if total%2 != 0 {
        return false
    }
    target := total / 2
    mp := make(map[entry]bool)

    var dfs func(int, int) bool
    dfs = func(index, sum int) bool {
        if sum == target {
            return true
        }
        if index == len(nums) || sum > target {
            return false
        }

        key := entry{index, sum}
        if mp[key] {
            return false
        }

        if dfs(index+1, sum+nums[index]) ||
            dfs(index+1, sum) {
            return true
        }

        mp[key] = true
        return false
    }

    return dfs(0, 0)
}
```

这个版本会直接访问 `nums[index]`，所以必须先判断 `index == len(nums)`。同时，`sum == target` 放在前面，保证恰好选择完最后一个元素时仍能返回成功。

## for 和选 / 跳过的复杂度区别

这里比较的是**加了缓存以后**的两种写法。

可以按照“有多少个状态 × 每个状态自身做多少工作”来计算。子状态的工作会计入子状态，不能又把整段子递归的工作重复算到父状态上。

### 一个状态直接发出几次调用

仍以 `nums = [1, 2, 3, 7, 21]`、`target = 17` 为例，计算当前状态 `dfs(1,1)`，后面有四个元素 `[2,3,7,21]`。

```mermaid
flowchart LR
    subgraph F["for：枚举下一次选哪个元素"]
        direction TB
        F0["dfs(1, 1)"] --> F1["选 2：dfs(2, 3)"]
        F0 --> F2["选 3：dfs(3, 4)"]
        F0 --> F3["选 7：dfs(4, 8)"]
        F0 --> F4["选 21：dfs(5, 22)"]
    end
    subgraph B["选 / 跳过：只决定当前元素"]
        direction TB
        B0["dfs(1, 1)"] --> B1["选 2：dfs(2, 3)"]
        B0 --> B2["跳过 2：dfs(2, 1)"]
    end
```

本例所有子分支都失败，所以 `for` 版本会发出四次直接调用，选 / 跳过版本会发出两次。

跳过 `2` 后，`3、7、21` 由 `dfs(2,1)` 这个新状态处理。那些工作会计算在后面的状态上，当前的 `dfs(1,1)` 只负责两次转移。

即使某个子调用已经命中缓存，发起调用、查询 map、拿到 `false` 仍然需要执行。缓存避免再次展开该子状态，却不会让父状态的循环迭代消失。

### 按状态和转移次数计算

设 `T = target`。每个 `index` 最多对应 `T+1` 个不同的 `sum`，非终止状态最多有 `n(T+1)` 个。

对于 `for` 版本：

```text
index = 0：每个状态最多枚举 n 个后续元素
index = 1：每个状态最多枚举 n-1 个后续元素
……
index = n-1：每个状态最多枚举 1 个后续元素

转移次数上界：
(T+1) × [n + (n-1) + ... + 1]
= (T+1) × n(n+1)/2

时间上界：O(n² × T)
```

对于选 / 跳过版本：

```text
每个非终止状态最多做 2 次转移

转移次数上界：
(T+1) × [2 + 2 + ... + 2]  // 共 n 项
= 2n(T+1)

时间上界：O(n × T)
```

以上按 map 查询和写入通常为 `O(1)` 计算。实际可达状态可能少于这个上界，成功分支也会提前返回。

### 为什么之前没有额外乘 n，这里却出现了 n²

未加缓存时，按照整棵子集树的调用次数统计，每条 `for` 递归边都已经包含在 `2^n` 个调用中，不需要额外乘 `n`。

加缓存后，按照不同的 `(index, sum)` 状态统计。多个调用可能命中同一个状态，虽然不会再次展开它，但调用和查缓存的操作仍然存在，所以要单独统计每个状态发出的转移次数。

两种分析都在统计实际工作量，只是计数对象不同：

- 未加缓存：统计子集树上的所有递归调用。
- 加缓存：统计不同状态各展开一次时产生的全部调用，包括命中缓存的调用。

| 写法               | 最坏时间复杂度或上界 | 空间复杂度 |
| ------------------ | -------------------- | ---------- |
| 原始 DFS，未加缓存 | `O(2^n)`             | `O(n)`     |
| for 枚举 + 记忆化  | 上界 `O(n² × T)`     | `O(n × T)` |
| 选 / 跳过 + 记忆化 | 上界 `O(n × T)`      | `O(n × T)` |

空间包含缓存和递归栈；记忆化版本的递归栈仍是 `O(n)`。

题目中 `T <= 200 × 100 / 2 = 10000`，选 / 跳过版本最多约有 `200 × 10001`，也就是 200 万个非终止状态，比枚举指数数量的子集更可控。
