import { StrictMode, lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import './index.css'
import './i18n'
import { AuthProvider, useAuth } from './context/AuthContext'
import { configError } from './lib/supabase'
import { loadCrops } from './lib/crops'
import Layout from './components/Layout'
import LanguagePicker from './components/LanguagePicker'
import ErrorBoundary from './components/ErrorBoundary'
import { Loading } from './components/ui'
import Landing from './pages/Landing'
import Login from './pages/Login'

const FarmerDashboard = lazy(() => import('./pages/farmer/FarmerDashboard'))
const NewListing = lazy(() => import('./pages/farmer/NewListing'))
const Rewards = lazy(() => import('./pages/farmer/Rewards'))
const Store = lazy(() => import('./pages/farmer/Store'))
const AgriMachine = lazy(() => import('./pages/farmer/AgriMachine'))
const AgriShield = lazy(() => import('./pages/farmer/AgriShield'))
const AgriFinance = lazy(() => import('./pages/farmer/AgriFinance'))
const LandMarketplace = lazy(() => import('./pages/land/LandMarketplace'))
const BuyLand = lazy(() => import('./pages/land/BuyLand'))
const SellLand = lazy(() => import('./pages/land/SellLand'))
const RentLand = lazy(() => import('./pages/land/RentLand'))
const LeaseLand = lazy(() => import('./pages/land/LeaseLand'))
const LandDetail = lazy(() => import('./pages/land/LandDetail'))
const VerifyBuyer = lazy(() => import('./pages/land/VerifyBuyer'))
const BuyerDashboard = lazy(() => import('./pages/buyer/BuyerDashboard'))
const Browse = lazy(() => import('./pages/buyer/Browse'))
const Wallet = lazy(() => import('./pages/buyer/Wallet'))
const ListingDetail = lazy(() => import('./pages/ListingDetail'))
const Deals = lazy(() => import('./pages/Deals'))
const Market = lazy(() => import('./pages/Market'))
const IndiaPrices = lazy(() => import('./pages/IndiaPrices'))
const Assistant = lazy(() => import('./pages/Assistant'))
const Profile = lazy(() => import('./pages/Profile'))
const Admin = lazy(() => import('./pages/admin/Admin'))
const AgriCollect = lazy(() => import('./pages/agricollect/AgriCollect'))

function Home() {
  const { role } = useAuth()
  if (role === 'admin') return <Navigate to="/admin" replace />
  return role === 'buyer' ? <BuyerDashboard /> : <FarmerDashboard />
}

function Only({ roles, children }) {
  const { role } = useAuth()
  return roles.includes(role) || role === 'admin' ? children : <Navigate to="/" replace />
}

function PublicShell({ children }) {
  const { t } = useTranslation()
  return (
    <div className="min-h-screen flex flex-col">
      <header className="app-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="brand-lockup flex items-center gap-2.5 font-bold">
            <img src="/favicon.svg" alt="" className="w-8 h-8" />
            <span>{t('app.name')}</span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/" className="nav-link">{t('common.backToHome')}</Link>
            <LanguagePicker compact />
            <Link to="/login" className="px-3.5 py-2 rounded-lg bg-green-800 text-white text-sm font-semibold hover:bg-green-900">{t('common.login')}</Link>
          </div>
        </div>
      </header>
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-7">
        {children}
      </main>
    </div>
  )
}

function PublicMarket() {
  return <PublicShell><Market /></PublicShell>
}

function PublicIndiaPrices() {
  return <PublicShell><IndiaPrices /></PublicShell>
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
        <Route path="/market" element={<Suspense fallback={<Loading />}><PublicMarket /></Suspense>} />
        <Route path="/india-prices" element={<Suspense fallback={<Loading />}><PublicIndiaPrices /></Suspense>} />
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
          <Route path="agrishield" element={<Only roles={['farmer']}><AgriShield /></Only>} />
          <Route path="agrifinance" element={<Only roles={['farmer']}><AgriFinance /></Only>} />
          <Route path="machinery" element={<AgriMachine />} />
          <Route path="agricollect" element={<Only roles={['farmer', 'buyer']}><AgriCollect /></Only>} />
          <Route path="land" element={<LandMarketplace />} />
          <Route path="land/buy" element={<BuyLand />} />
          <Route path="land/sell" element={<SellLand />} />
          <Route path="land/rent" element={<RentLand />} />
          <Route path="land/lease" element={<LeaseLand />} />
          <Route path="land/verify" element={<VerifyBuyer />} />
          <Route path="land/:id" element={<LandDetail />} />
          <Route path="browse" element={<Browse />} />
          <Route path="wallet" element={<Only roles={['buyer']}><Wallet /></Only>} />
          <Route path="listing/:id" element={<ListingDetail />} />
          <Route path="deals" element={<Deals />} />
          <Route path="market" element={<Market />} />
          <Route path="india-prices" element={<IndiaPrices />} />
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
