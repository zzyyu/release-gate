# ReleaseGate 发版评审工作台 · 界面设计

## 参考的第三方实屏和设计稿

| 参考 | 应用 | 不照搬 |
| --- | --- | --- |
| [Linear 评审工作流](https://linear.app/docs/triage)与 [My Issues 实屏](https://linear.app/docs/my-issues) | 常驻工作区导航；变更按仓库分组，一侧是清单，一侧读所选条目 | 不引入通用项目管理或额外工单状态 |
| [Octopus 项目仪表板实屏](https://octopus.com/docs/projects/project-dashboard/) | 当前版本显眼，发版前的三段顺序和缺项分开显示 | 不捏造环境、部署进度、统计 |
| [GitHub Primer 的 Figma 组件稿](https://primer.github.io/design/guides/figma/)与 [PageLayout](https://primer.style/product/components/page-layout/) | 导航/主区/详情区各有固定职责；窄屏时改成纵向并保留相同信息 | 不复制品牌、样式文件或外部组件代码 |
| [Argos Review 实屏](https://argos-ci.com/review) | 测试记录和证据并列；同一报告中明确标识的改前、改后图片并排 | 首版不做像素差异计算，不将截图对比当作功能通过 |

设计方法参考 [Impeccable](https://github.com/pbakaus/impeccable) 的 Operate 与 Critique：按任务减少选项和跳转，保留定位与反馈，实测窄屏；没有安装或运行第三方技能脚本。

## 从概念到实现

- **版本总览：** 当前版本、候选范围 → 批次验收 → 管理员审批；右侧只写真实发版条件与最近证据。
- **变更评审：** 独立地址，能按仓库、归属、编号或标题查找；保留 GitHub 原始链接，右边看意见、依赖和提交。切换版本后不串数据。
- **测试证据：** 左侧选记录，右侧直接看到内容、当前修订和附件。文件名能明确配对时才显示改前/改后，不能配对的保留原附件。标记过期证据，不拿旧记录报通过。
- **发版记录 / 审核规则：** 保持专页。未登录看不到私有导航及数据。模型 MCP 和后台审批边界保持原样。
- **手机：** 导航折叠；清单、详情和比较照片改用更窄的流式布局。未经授权的测试证据下载仍拒绝。

概念稿中的数值和数据不属于验收；浏览器验证图片使用显式标记的测试数据。
