# 目录组织与迁移

## 分类依据

先读内容与真实调用图，区分领域、稳定子域、功能复合名称和外部契约。已有目录优先复用；去掉冗余域前缀后，文件仍须能清楚表达职责。

| 路径及上下文 | 决策 | 理由 |
| --- | --- | --- |
| `client/agent-transport.ts`，agent 是独立通信子域 | `client/agent/transport.ts` | agent 归目录，transport 是职责。 |
| `providers/tencent-lifecycle.ts`，腾讯 provider 实现 | `providers/tencent/lifecycle.ts` | provider 归组，文件描述生命周期职责。 |
| `order/order.rules.ts`，内部规则文件 | `order/rules.ts` | order 已由目录表达。 |
| `client/agent/retry-policy.ts` | 保留 | retry-policy 是完整功能名。 |
| `format/iso-date.ts`，单一日期格式化功能 | 保留 | iso-date 不是两个独立领域，不创建 iso/date.ts。 |
| `app/order-detail/page.tsx` | 保留 | order-detail 是功能名称，page.tsx 是框架入口。 |
| `order/order.module.ts`，项目框架约定的模块发现名称 | 保留 | 有真实框架约定依据，不能仅按前缀删除。 |
| `dist/worker-entry.js`，已发布入口产物 | 保留外部路径 | 若内部源码移动，同步打包配置以保持产物契约。 |

以上是语义判断示例，不是可自动套用的字符串替换表。对普通内部 service/controller 等文件，职责后缀本身不证明完整文件名必须保留；先查框架或项目发现机制。

## 迁移步骤

1. 列出文件职责、领域和调用方；静态引用之外也要确认运行时加载和外部消费者。建立 old→new 映射，单独记录保持不动的约定路径及理由。
2. 按映射移动内部源码，同步静态/动态 import、require、exports（含包导出）、路径别名和资源加载路径。
3. 同步测试发现/glob、fixture 路径、脚本命令中的源码路径、Docker COPY、安装包生成/打包配置及维护文档；确认测试仍被发现，fixture 和产物仍可用。
4. 只重组源码内部路径。不能依据文件名改 URL、命令名、配置键、数据库字段、机器协议或发布 ID。命令实现所在路径可同步，用户输入的命令名称应保留。
5. 存在真实外部路径调用时，记录消费者（如发布包 exports、已部署脚本或已知下游 import）并决定是否保留薄入口。没有证据时更新内部调用方，不预防性增设兼容文件。
6. 检查旧路径残留，逐项确认是有效契约、历史记录还是迁移遗漏。禁止用 barrel 或兼容入口掩盖遗漏；检查循环依赖与层方向。
7. 按风险验证类型/构建、真实入口或动态加载、受影响测试及必要打包场景。映射文件数、测试发现数和产物路径应能对账；不以「编译通过」代替路径消费者验证。

## 映射记录示例

| old | new | 需要同步的消费者 | 保持的外部语义 |
| --- | --- | --- | --- |
| `client/agent-transport.ts` | `client/agent/transport.ts` | 静态与动态 import、测试 glob、fixture、打包配置 | transport 协议、URL 和配置键。 |
| `providers/tencent-lifecycle.ts` | `providers/tencent/lifecycle.ts` | provider 注册表、require、脚本源码参数、Docker COPY | provider ID、命令名称和发布 ID。 |

记录实际存在的消费者；表中的类别是检查范围，不代表每个项目都存在这些调用。
