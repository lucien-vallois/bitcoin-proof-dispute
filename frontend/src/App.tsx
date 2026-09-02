import { lazy, Suspense } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'
import { isContractConfigured } from './config/wagmi'
import { useI18n } from './i18n'

const Home = lazy(() => import('./pages/Home'))
const CreateDispute = lazy(() => import('./pages/CreateDispute'))
const DisputeDetail = lazy(() => import('./pages/DisputeDetail'))
const MyDisputes = lazy(() => import('./pages/MyDisputes'))

function RouteFallback() {
  const { t } = useI18n()

  return (
    <div className="surface-panel p-6 muted-copy">
      {t('app.loading')}
    </div>
  )
}

function App() {
  const { t } = useI18n()

  if (!isContractConfigured) {
    return (
      <div className="app-shell items-center justify-center p-6 text-center">
        <div className="surface-panel max-w-lg p-8">
          <div className="brand-mark mx-auto mb-5">B</div>
          <h1 className="mb-3 text-2xl font-bold text-[var(--ink-strong)]">{t('app.contractNotConfigured.title')}</h1>
          <p className="mb-2 text-[var(--muted-strong)]">
            {t('app.contractNotConfigured.setup')}
          </p>
          <p className="text-sm muted-copy">{t('app.contractNotConfigured.blocked')}</p>
        </div>
      </div>
    )
  }

  return (
    <Router>
      <Layout>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/create" element={<CreateDispute />} />
            <Route path="/dispute/:id" element={<DisputeDetail />} />
            <Route path="/my-disputes" element={<MyDisputes />} />
          </Routes>
        </Suspense>
      </Layout>
    </Router>
  )
}

export default App
