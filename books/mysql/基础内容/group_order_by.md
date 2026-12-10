---
id: group_order_by_0x01
title: 分组和排序
order: 1
---

# group by & order by 的场景

1，order by 从英文里理解就是行的排序方式，默认的为升序。 order by 后面必须列出排序的字段名，可以是多个字段名。

2，group by 从英文里理解就是分组。必须有“聚合函数”来配合才能使用，使用时至少需要一个分组标志字段。

3，在使用group by的语句中，只能select用于分类的列（表达式），或聚合函数。where条件用于group by之前，having用于group by 之后对结果进行筛选。
