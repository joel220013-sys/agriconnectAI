import { StrictMode, lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './index.css'
import './i18n'
import { AuthProvider, useAuth } from './context/AuthContext'
import { configError } from './lib/supabase'
import { loadCrops } from './lib/crops'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'
import { Loading } from './components/ui'
import Landing from './pages/Landing'
import Login from './pages/Login'

const FarmerDashboard = lazy(() => import('./pages/farmer/FarmerDashboard'))
const NewListing = lazy(() => import('./pages/farmer/NewListing'))
const Rewards = lazy(() => import('./pages/farmer/Rewards'))
const Store = lazy(() => import('./pages/farmer/Store'))
const BuyerDashboard = lazy(() => import('./pages/buyer/BuyerDashboard'))
const Browse = lazy(() => import('./pages/buyer/Browse'))
const Wallet = lazy(() => import('./pages/buyer/Wallet'))
const ListingDetail = lazy(() => import('./pages/ListingDetail'))
const Deals = lazy(() => import('./pages/Deals'))
const Market = lazy(() => import('./pages/Market'))
const Assistant = lazy(() => import('./pages/Assistant'))
const Profile = lazy(() => import('./pages/Profile'))
const Admin = lazy(() => import('./pages/admin/Admin'))

function Home() {
  const { role } = useAuth()
  if (role === 'admin') return <Navigate to="/admin" replace />
  return role === 'buyer' ? <BuyerDashboard /> : <FarmerDashboard />
}

function Only({ roles, children }) {
  const { role } = useAuth()
  return roles.includes(role) || role === 'admin' ? children : <Navigate to="/" replace />
}

function App() {
  const { session, profile, loading } = useAuth()
  const [cropsReady, setCropsReady] = useState(false)
  useEffect(() => { loadCrops().catch(console.error).finally(() => setCropsReady(true)) }, [])
  if (configError) return <div className="p-8 max-w-xl mx-auto"><h1 className="text-xl font-bold mb-2">Setup needed</h1><p>{configError}</p></div>
  if (loading || !cropsReady) return <Loading />
  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/market" element={<Suspense fallback={<Loading />}><div className="max-w-6xl mx-auto p-4"><Market /></div></Suspense>} />
        <Route path="*" element={<Landing />} />
      </Routes>
    )
  }
  if (!profile) return <Loading />
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="sell" element={<Only roles={['farmer']}><NewListing /></Only>} />
          <Route path="rewards" element={<Only roles={['farmer']}><Rewards /></Only>} />
          <Route path="store" element={<Only roles={['farmer']}><Store /></Only>} />
          <Route path="browse" element={<Browse />} />
          <Route path="wallet" element={<Only roles={['buyer']}><Wallet /></Only>} />
          <Route path="listing/:id" element={<ListingDetail />} />
          <Route path="deals" element={<Deals />} />
          <Route path="market" element={<Market />} />
          <Route path="assistant" element={<Assistant />} />
          <Route path="profile" element={<Profile />} />
          <Route path="admin" element={<Only roles={['admin']}><Admin /></Only>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
