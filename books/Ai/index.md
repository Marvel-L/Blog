---
id: Ai-Start-0x01
title: 'Ai Start'
draft: false
---

# Agents.Md

AGENTS.md 是 OpenAI Codex、Google Jules、Cursor 等项目共同推动的开放约定，不是所有模型必须遵守的规则。

## 为什么 AGENTS.md 还要指向 ai-rules

这是**团队自己的文档组织方式**，不是规范要求。

```markdown
## 7. AI 编码限制与代码归属规范

> 本节用于约束 AI（Aime / Copilot / Cursor 等）在本仓库内的**代码归属决策**。AI 收到编码任务后，**必须**先按"7.2 路由入口"匹配到对应类别文件，再遵循该文件里的详细规则；详细规则文件位于仓库根目录的 [`ai_coding_rules/`](./ai_coding_rules/) 目录。
```

```markdown
## 1. 路由入口（AI 决策第一步）

AI 收到编码任务后，先判断"这段代码属于哪个业务能力"，再对号入座到下列文件：

| 你要写的功能                                                                             | 归属类别       | 详细规则文件                                                                     |
| ---------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------- |
| 合同状态流转 / 审批引擎 / 报价合同 / 元数据 / 结算 / 事件 / 免签 / 优惠券 / 业务模式条款 | 核心业务引擎   | [`01_core_business_engines.md`](./01_core_business_engines.md)                   |
| 消息通知 / 飞书审批 / 飞书 & Lark 服务 / 进程内事件总线                                  | 通知与协同     | [`02_notification_and_collaboration.md`](./02_notification_and_collaboration.md) |
| RocketMQ 生产 / 消费 / 数据同步 / 数据比对 / 定时任务                                    | 数据与异步链路 | [`03_data_and_async.md`](./03_data_and_async.md)                                 |
| 审核人分配 / 催办 / 风险条款 / 风险审核 / 风控规则                                       | 审核人与风险   | [`04_reviewer_and_risk.md`](./04_reviewer_and_risk.md)                           |
| 多环境差异 / 权限 / 主数据                                                               | 配置与多环境   | [`05_config_and_multi_env.md`](./05_config_and_multi_env.md)                     |
| 合同模板 / 模板变量替换 / Word 转换 / 免税转换                                           | 模板与文档处理 | [`06_template_and_document.md`](./06_template_and_document.md)                   |
| account / quote / metaext / metaattachment / cooperationrecord 等被多包共用的下沉能力    | 二级支撑子域   | [`07_support_subdomain.md`](./07_support_subdomain.md)                           |
| 通用校验 / 评论 / 操作记录 / 公共工具                                                    | 通用与校验     | [`08_common_and_validation.md`](./08_common_and_validation.md)                   |
| 顶层保留文件 / 遗留入口 / 未匹配到子包                                                   | 顶层与遗留     | [`09_root_and_legacy.md`](./09_root_and_legacy.md)                               |
```

# Skills & Promtps

只看正文，一个简单 Skill 完全可以就是一段 Prompt

差别不在文字写得多高级，而在于它有没有被包装成工具能**发现、按需加载、反复使用的任务说明**。

标准 Skill 用名称和描述说明 “什么时候用”，用 SKILL.md 正文说明 “怎么做”，还可以附模板、参考资料或脚本；没有脚本也可以是 Skill。

```markdown
---
name: add-contract-appendix
description: 用于新增合同附录场景，包含新增合同附录流程以及根据业务条件判断主模板是否关联本次新增的附录。
---
```

## 区别

**不是 “SOP 变成了 Prompt”，而是 “用 Prompt 提出这次需求，用 Skill 复用这类需求的 SOP，把需要稳定重复的动作交给脚本”。** 脚本是可选的，IDE 也是可选的；把 Skill 放进某个客户端支持的目录，解决的是**它能不能被自动发现**，而不是**脚本能不能运行**。

你说对了一半：**开放规范定义 Skill 怎么写，Agent 客户端决定怎么发现和加载它，而具体的 Skill 完全可以由你们团队自己定义。** 所以不是“官方定，还是开发定”二选一：前者定格式，后者写内容。

拿你们的“报价项加字段”来说，**同一份 SOP，正文可以一字不改**，区别在于怎么用：

- **作为 Prompt 模板**：你把 SOP 存在仓库里，需要时手动发给 AI。Prompt 从来不只存在于记忆里，也可以是文件、模板，甚至由程序每次自动带上。
- **作为 Skill**：你给 SOP 起名叫“报价项加字段”，写明“上游新增报价字段且需要落库时使用”，按约定放好 SKILL.md，也可以附上验收脚本。支持它的 Agent 就能先看到名称和适用场景，碰到对应任务时再加载正文。

所以，**不是“Prompt 装进 IDE 就叫 Skill”，而是“把一类任务的做法，封装成 Agent 能发现、能按需使用的包”**。负责装配的是 Agent 软件，不是大模型本身；你们甚至可以在自己的后端实现这套加载逻辑，不需要 IDE。

## Simple

````markdown
---
name: add-template-replace
description: '为合同模板新增一个自定义的可替换参数'
---

## 简介

本 Skill 用于在火山引擎合同流程服务（`volc_contract_process`）中，新增一个合同模板的动态替换参数。

合同模板中常包含如 `{{.Operator}}` 或 `{{.CommodityList}}` 等占位符，这些占位符在合同生成时，会由后端服务动态查询并替换为实际值。每一个占位符都对应一个 `ReplaceHandler` 实现。

本指南将覆盖从参数设计、代码实现、单元测试到最终注册的全过程。

### 适用场景

- 需要在火山引擎的电子合同模板中增加新的动态字段（例如：新的业务负责人信息、特定的产品条款、动态计算的日期等）。
- 新增的字段值需要通过查询数据库、调用 RPC 服务或基于现有合同数据计算得出。

### 触发时机

- 当需要在合同模板中添加一个新的占位符 `{{.NewParameter}}` 并实现其取值逻辑时。

## 输入与输出说明

- **输入**:
  - `FieldCode (string)`: 新参数的唯一标识符，必须与合同模板中的占位符名称（`{{.FieldName}}` 中的 `FieldName`）完全一致，遵循大驼峰命名法。
  - `FieldType (string)`: 参数的渲染类型，决定了该参数在合同文本上的展示方式。
- **输出**:
  - 实现 `ReplaceHandler` 接口的 Go 源文件。
  - 更新后的 `init.go` 注册文件。
  - 对应的单元测试文件。

## 执行步骤与校验

### 步骤 1：设计参数

在开始编码前，首先明确新参数的 `FieldCode` 和 `FieldType`。

1.  **确定 `FieldCode`**:
    - 这是参数的唯一标识，与合同模板中的占位符 `{{.YourFieldCode}}` 对应。
    - 必须使用**大驼峰命名法** (Upper Camel Case)，例如 `MyNewParam`。

2.  **选择 `FieldType`**:
    - `FieldType` 决定了参数值的渲染形式。根据需求从 `volc_contract_process/pkg/const/template.go` 文件中选择一个合适的类型常量。
    - **文本型 (`_const.TEMPLATE_REPLACE_TYPE_TEXT`)**:
      - 用于返回单个字符串、数字或日期等简单文本。
      - 适用于如“经办人姓名”、“合同编号”、“生效日期”等场景。
    - **表格型 (`_const.TEMPLATE_REPLACE_TYPE_TABLE`)**:
      - 用于返回结构化的二维数据，如产品列表、费用明细等。
      - 返回值需要是 `*bizmodels.TableReplaceData` 类型。
    - 其他类型如 `datePicker`, `inputNumber` 等，遵循 `const` 包中的定义。

### 步骤 2：新增 Handler 实现文件

1.  **创建文件**:
    - 在 `biz/service/templatereplace/handler/` 目录下创建一个新的 Go 文件。
    - 文件名应为 `FieldCode` 的**下划线小写**形式。例如，`FieldCode` 为 `MyNewParam`，则文件名为 `my_new_param.go`。

2.  **编写代码骨架**:
    - 新文件需要实现 `ReplaceHandler` 接口，包含 `FieldCode()`, `FieldType()`, `Process()` 三个方法。
    - 提供一个公开的构造函数，例如 `NewReplaceMyNewParamHandler()`。

#### 代码骨架：文本型 (Text)

以下是一个返回文本类型参数的最小可用示例。它模拟了从 `data` 中获取某个 ID，然后调用外部服务获取名称的过程。

```go
// biz/service/templatereplace/handler/my_new_param.go

package handler

import (
    "code.byted.org/gopkg/context"
    "code.byted.org/gopkg/logs"

    "volc_contract_process/biz/bizmodels"
    _const "volc_contract_process/pkg/const"
    "volc_contract_process/pkg/errors"
    "volc_contract_process/pkg/proxy/larkc" // 示例：假设需要调用 Lark 服务
)

// NewReplaceMyNewParamHandler 创建一个新的 MyNewParam 处理器
func NewReplaceMyNewParamHandler() ReplaceHandler {
    return &replaceMyNewParamHandler{}
}

type replaceMyNewParamHandler struct {
    HandlerCommon
}

// FieldCode 返回参数的唯一标识符
func (h *replaceMyNewParamHandler) FieldCode() string {
    return "MyNewParam" // 必须与模板占位符 {{.MyNewParam}} 一致
}

// FieldType 返回参数的渲染类型
func (h *replaceMyNewParamHandler) FieldType() string {
    return _const.TEMPLATE_REPLACE_TYPE_TEXT
}

// Process 是核心处理逻辑，用于获取参数的实际值
func (h *replaceMyNewParamHandler) Process(ctx context.Context, data *bizmodels.ContractFullData) (interface{}, errors.APIError) {
    // 1. 从 data 中获取必要的输入信息，例如某个关联ID
    if data.Operator == "" {
        return nil, errors.ErrorCommon.WithArgs("缺少必要信息，例如业务经办人ID")
    }

    // 2. 调用下游服务或执行业务逻辑
    // 示例：根据经办人ID获取其部门信息
    employee, err := larkc.GetEmployeeByIDWithCache(ctx, data.Operator)
    if err != nil {
        logs.CtxError(ctx, "获取员工信息失败, employee_id: %s, err: %v", data.Operator, err)
        // 注意：不要将内部错误信息直接暴露给用户
        return nil, errors.ErrorCommon.WithArgs("查询经办人信息失败")
    }
    if employee == nil {
        return nil, errors.ErrorCommon.WithArgs("未找到经办人信息")
    }

    // 3. 返回最终的字符串结果
    return employee.DepartmentPath, nil
}
```
````

#### 代码骨架：表格型 (Table)

以下是一个返回表格类型参数的最小可用示例。它构造了一个包含多行多列数据的表格。

```go
// biz/service/templatereplace/handler/my_product_list.go

package handler

import (
    "code.byted.org/gopkg/context"
    "code.byted.org/gopkg/logs"

    "volc_contract_process/biz/bizmodels"
    _const "volc_contract_process/pkg/const"
    "volc_contract_process/pkg/errors"
    "volc_contract_process/pkg/proxy/quotecli" // 示例：假设需要调用报价服务
)

// NewReplaceMyProductListHandler 创建一个新的 MyProductList 处理器
func NewReplaceMyProductListHandler() ReplaceHandler {
    return &replaceMyProductListHandler{}
}

type replaceMyProductListHandler struct {
    HandlerCommon
}

func (h *replaceMyProductListHandler) FieldCode() string {
    return "MyProductList"
}

func (h *replaceMyProductListHandler) FieldType() string {
    return _const.TEMPLATE_REPLACE_TYPE_TABLE
}

func (h *replaceMyProductListHandler) Process(ctx context.Context, data *bizmodels.ContractFullData) (interface{}, errors.APIError) {
    if data.RelateQuoteNo == "" {
        return nil, errors.ErrorCommon.WithArgs("合同未关联报价单")
    }

    bizInfo, err := quotecli.GetQuoteBizInfoByQuoteNo(ctx, data.RelateQuoteNo)
    if err != nil {
        logs.CtxError(ctx, "获取报价信息失败, quote_no: %s, err: %v", data.RelateQuoteNo, err)
        return nil, errors.ErrInvalidParam.WithArgs("获取报价信息失败")
    }
    if bizInfo == nil || len(bizInfo.QuoteItems) == 0 {
        return nil, errors.ErrorCommon.WithArgs("报价单中无产品信息")
    }

    // headerMapList 是最终要渲染的表格数据
    var headerMapList []map[string][]interface{}

    for _, item := range bizInfo.QuoteItems {
        // headerMap 对应表格的一行数据
        headerMap := make(map[string][]interface{})

        // 模板中的列名 (如 {{range .MyProductList}}{{.ProductName}}{{end}} )
        // 对应这里的 map key ("ProductName")
        headerMap["ProductName"] = []interface{}{item.ProductName}
        headerMap["Config"] = []interface{}{item.Config}
        headerMap["Discount"] = []interface{}{item.Discount}

        // 一个单元格内可以有多行文本，通过 `[]interface{}` 实现
        headerMap["Description"] = []interface{}{
            "规格: " + item.Config,
            "地域: " + item.Region,
        }

        headerMapList = append(headerMapList, headerMap)
    }

    return &bizmodels.TableReplaceData{
        TableData: headerMapList,
    }, nil
}
```

### 步骤 3：注册 Handler

打开 `biz/service/templatereplace/handler/init.go` 文件，在 `AllHandler()` 函数返回的切片中，找到合适的分组，添加新的 Handler 构造函数。

## 质量规范与注意事项

- **错误处理**: `Process` 方法中遇到的所有错误都应通过 `logs.CtxError` 详细记录，但返回给上层的 `errors.APIError` 不应泄露底层实现细节和敏感信息。统一使用 `errors.ErrorCommon.WithArgs("对用户友好的错误提示")`。
- **日志**: 关键步骤和错误场景必须有日志。日志信息应包含关键上下文，如 `contract_no`, `quote_no` 等，便于问题排查。
- **缓存使用**: 对于会被频繁调用且数据短时间内不变的外部依赖（如查询用户信息），应考虑使用 `handler` 包中提供的 `_cache` 实例进行缓存。参考 `handler/api.go` 中的 `GetCreditConfigFromCache` 实现。
- **兼容老版本模板**: 如果新参数的逻辑与旧版模板不兼容，可以使用 `handler.IsOldVersion(ctx, tplKey, version, fieldCode)` 函数进行判断，并为新旧版本提供不同的实现。具体可参考 `commodity_list.go` 中的 `Process` 方法。
- **国际化/多语言**: 如果返回的文本需要支持多语言，请使用 `multienv.I18nFormat(ctx, "key")` 进行处理，而不是硬编码中文字符串。
- **命名约定**: 严格遵守 `FieldCode` (大驼峰) 和 `handler` 文件名 (小写下划线) 的命名约定。

```

```
