import { useEffect } from 'react'
export default function Overview() {
  useEffect(() => { window.location.replace('/desk/index.html') }, [])
  return <a href="/desk/index.html">打开工作台</a>
}
