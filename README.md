# 船舶机舱巡检

轮机员按路线巡检机舱设备并记录读数，缺陷和报警在交接班时逐条交接，坞修与证书到期都挂在同一台船舶上。

界面使用 React + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 React + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5223/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 船舶登记 | `vessel` | 船舶 | 船舶编号、船名、船籍港 |
| 机舱设备 | `cabin` | 机舱设备 | 设备编号、设备名称、所属船舶 |
| 巡检路线 | `route` | 路线 | 路线编号、路线名称、所属船舶 |
| 读数记录 | `reading` | 读数 | 读数编号、设备编号、读数项目 |
| 报警记录 | `alarm` | 报警 | 报警编号、设备编号、报警类型 |
| 值班日志 | `watch` | 值班日志 | 日志编号、船舶编号、值班时段 |
| 交接班 | `handover` | 交接单 | 交接单号、船舶编号、班次名称 |
| 油液取样 | `oil` | 油样 | 油样编号、设备编号、油品名称 |
| 备件点检 | `spares` | 备件 | 备件编号、备件名称、所在库位 |
| 坞修记录 | `dock` | 坞修单 | 坞修单号、船舶编号、坞修项目 |
| 证书到期 | `cert` | 证书 | 证书编号、船舶编号、证书名称 |
| 缺陷记录 | `defect` | 缺陷 | 缺陷编号、设备编号、缺陷描述 |
| 修理申请 | `work` | 修理单 | 修理单号、缺陷编号、修理内容 |
| 加油记录 | `fuel` | 加油单 | 加油单号、船舶编号、油品名称 |
| 淡水记录 | `freshwater` | 淡水记录 | 淡水编号、船舶编号、淡水舱位 |
| 废弃物记录 | `waste` | 废弃物 | 废弃物编号、船舶编号、废弃物类型 |
| 应急演练 | `drill` | 演练记录 | 演练编号、船舶编号、演练科目 |
| 登船登记 | `visitor` | 登船记录 | 登船编号、船舶编号、访客姓名 |
| 航海日志 | `logbook` | 航海日志 | 日志编号、船舶编号、航次编号 |
| 巡检报告 | `report` | 报告 | 报告编号、船舶编号、报告周期 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `engine-room-watch:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
