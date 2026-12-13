import { useParams } from 'react-router-dom'

import WorkbenchView from '../views/WorkbenchView.tsx'

export default function WorkbenchRoute() {
  const { moduleKey = '' } = useParams()
  return <WorkbenchView key={moduleKey} moduleKey={moduleKey} />
}
