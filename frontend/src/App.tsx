import { NavLink, Route, Routes } from 'react-router-dom'

import Overview from './views/Overview'
import WorkbenchRoute from './views/WorkbenchRoute'

const navItems = [{ label: "运营概览", path: "/" }, { label: "船舶登记", path: "/vessel" }, { label: "机舱设备", path: "/cabin" }, { label: "巡检路线", path: "/route" }, { label: "读数记录", path: "/reading" }, { label: "报警记录", path: "/alarm" }, { label: "值班日志", path: "/watch" }, { label: "交接班", path: "/handover" }, { label: "油液取样", path: "/oil" }, { label: "备件点检", path: "/spares" }, { label: "坞修记录", path: "/dock" }, { label: "证书到期", path: "/cert" }, { label: "缺陷记录", path: "/defect" }, { label: "修理申请", path: "/work" }, { label: "加油记录", path: "/fuel" }, { label: "淡水记录", path: "/freshwater" }, { label: "废弃物记录", path: "/waste" }, { label: "应急演练", path: "/drill" }, { label: "登船登记", path: "/visitor" }, { label: "航海日志", path: "/logbook" }, { label: "巡检报告", path: "/report" }]

export default function App() {

  return (
    <div className="app-shell">
      <aside className="app-side">
        <h1 className="app-title">船舶机舱巡检</h1>
        <nav className="nav-list">
          {navItems.map((item) => (
            <NavLink end key={item.path} to={item.path} className="nav-item">
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="app-main">
        <header className="app-head">
          <span className="head-desc">轮机员按路线巡检机舱设备并记录读数，缺陷和报警在交接班时逐条交接，坞修与证书到期都挂在同一台船舶上。</span>
        </header>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/:moduleKey" element={<WorkbenchRoute />} />
        </Routes>
      </main>
    </div>
  )
}
