import i18n from '../i18n'

const slug = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
// empty names (e.g. a listing without a state) stay empty instead of showing the bare key "db.states."
const tr = (key, fallback, vars) => (key.endsWith('.') ? (fallback || '') : i18n.t(key, { defaultValue: fallback, ...(vars || {}) }))

function trCropEn(name) {
  if (!name) return ''
  const enCrops = i18n.getResourceBundle('en', 'translation')?.crops || {}
  const low = name.toLowerCase()
  const id = Object.keys(enCrops).find((k) => enCrops[k]?.toLowerCase() === low)
  return id ? i18n.t(`crops.${id}`, { defaultValue: name }) : name
}

const trUnit = (u) => (u ? i18n.t(`common.${u}`, { defaultValue: u }) : '')

export function tCompanyName(name) {
  return tr(`db.companies.${slug(name)}`, name)
}

export function tRule(code, fallback) {
  return tr(`db.rules.${code}`, fallback)
}

export function tOfferTitle(title) {
  return tr(`db.offerTitles.${slug(title)}`, title)
}

export function tOfferDesc(desc) {
  return tr(`db.offerDescs.${slug(desc)}`, desc)
}

export function tProductName(name) {
  return tr(`db.productNames.${slug(name)}`, name)
}

export function tProductDesc(desc) {
  return tr(`db.productDescs.${slug(desc)}`, desc)
}

export function tUnitLabel(label) {
  return tr(`db.unitLabels.${slug(label)}`, label)
}

export function tStateName(state) {
  return tr(`db.states.${slug(state)}`, state)
}

export function tMarketName(name) {
  return tr(`db.markets.${slug(name)}`, name)
}

const EXACT_REASONS = {
  'Welcome bonus for free registration': 'db.ledger.welcome',
  'Profile completed': 'db.ledger.profile',
  'Listed produce for sale': 'db.ledger.listing',
  'Daily check-in': 'db.ledger.checkin',
  'Used the AI assistant': 'db.ledger.assistant',
  'Delivery completed': 'db.ledger.delivery',
  'Buyer confirmed quality matched the listing': 'db.ledger.accurate',
  'Sale cancelled — points reversed': 'db.ledger.saleReversed',
}

export function tLedgerReason(reason) {
  if (!reason) return ''
  const exact = EXACT_REASONS[reason]
  if (exact) return i18n.t(exact, { defaultValue: reason })
  if (reason.startsWith('Sale confirmed: ')) {
    const item = trCropEn(reason.slice('Sale confirmed: '.length))
    return i18n.t('db.ledger.saleConfirmed', { item, defaultValue: reason })
  }
  if (reason.startsWith('Redeemed: ')) {
    const title = reason.slice('Redeemed: '.length)
    return i18n.t('db.ledger.redeemed', { item: tOfferTitle(title), defaultValue: reason })
  }
  if (reason.startsWith('Used at checkout ')) {
    return i18n.t('db.ledger.checkout', { order: reason.slice('Used at checkout '.length), defaultValue: reason })
  }
  if (reason.startsWith('Points refunded for cancelled ')) {
    return i18n.t('db.ledger.refundOrder', { order: reason.slice('Points refunded for cancelled '.length), defaultValue: reason })
  }
  return reason
}

export function tWalletDesc(desc) {
  if (!desc) return ''
  if (desc.startsWith('Wallet top-up via ')) {
    return i18n.t('db.wallet.topup', { provider: desc.slice('Wallet top-up via '.length), defaultValue: desc })
  }
  if (desc.startsWith('Payment held in escrow for ')) {
    return i18n.t('db.wallet.hold', { receipt: desc.slice('Payment held in escrow for '.length), defaultValue: desc })
  }
  if (desc.startsWith('Released to farmer for ')) {
    return i18n.t('db.wallet.release', { receipt: desc.slice('Released to farmer for '.length), defaultValue: desc })
  }
  if (desc.startsWith('Refund for cancelled ')) {
    return i18n.t('db.wallet.refund', { receipt: desc.slice('Refund for cancelled '.length), defaultValue: desc })
  }
  return desc
}

const EXACT_NOTIF = {
  'You have been outbid': 'db.notif.outbidTitle',
  'Your bid was accepted!': 'db.notif.acceptedTitle',
  'Payment successful': 'db.notif.paySuccessTitle',
  'Buyer has paid': 'db.notif.buyerPaidTitle',
  'Payment needed': 'db.notif.payNeededTitle',
  'Payment released': 'db.notif.payoutTitle',
  'Money added to wallet': 'db.notif.walletTopupTitle',
  'Low wallet balance': 'db.notif.lowBalTitle',
  'Coupon unlocked': 'db.notif.couponTitle',
  'Order placed': 'db.notif.orderPlacedTitle',
  'Listing withdrawn': 'db.notif.withdrawnTitle',
  'Listing sold to another buyer': 'db.notif.soldOtherTitle',
  'Bid rejected': 'db.notif.bidRejectedTitle',
  'Deal cancelled': 'db.notif.cancelledTitle',
  'You are now a verified buyer.': 'db.notif.verifiedBody',
  'Your verification status changed.': 'db.notif.verifyChangedBody',
  'The farmer withdrew a listing you bid on.': 'db.notif.withdrawnBody',
  'The farmer declined your bid. You can bid again.': 'db.notif.bidRejectedBody',
}

export function tNotifTitle(title) {
  if (!title) return ''
  if (EXACT_NOTIF[title]) return i18n.t(EXACT_NOTIF[title], { defaultValue: title })
  const mPts = title.match(/^\+(\d+) reward points$/)
  if (mPts) return i18n.t('db.notif.rewardPtsTitle', { points: mPts[1], defaultValue: title })
  const mBid = title.match(/^New bid: Rs (\S+)\/(\S+)$/)
  if (mBid) return i18n.t('db.notif.newBidTitle', { amount: `₹${mBid[1]}/${trUnit(mBid[2])}`, defaultValue: title })
  if (title.startsWith('New bid: ')) return i18n.t('db.notif.newBidTitle', { amount: title.slice('New bid: '.length), defaultValue: title })
  if (title.startsWith('Verification ')) {
    const st = title.slice('Verification '.length)
    return i18n.t('db.notif.verifyTitle', { status: i18n.t(`admin.verify_${st}`, { defaultValue: st }), defaultValue: title })
  }
  if (title.startsWith('Order ')) {
    const st = title.slice('Order '.length)
    return i18n.t('db.notif.orderStatusTitle', { status: i18n.t(`order.status_${st}`, { defaultValue: st }), defaultValue: title })
  }
  return title
}

export function tNotifBody(body) {
  if (!body) return ''
  if (EXACT_NOTIF[body]) return i18n.t(EXACT_NOTIF[body], { defaultValue: body })
  if (EXACT_REASONS[body]) return tLedgerReason(body)
  let m = body.match(/^Rs (\S+) paid from wallet and held safely until delivery \((\S+)\)$/)
  if (m) return i18n.t('db.notif.paySuccessBody', { amount: m[1], receipt: m[2], defaultValue: body })
  m = body.match(/^Rs (\S+) is secured in escrow\. It is released to you after delivery\.$/)
  if (m) return i18n.t('db.notif.buyerPaidBody', { amount: m[1], defaultValue: body })
  m = body.match(/^Add funds to your wallet and pay Rs (\S+) to confirm this purchase\.$/)
  if (m) return i18n.t('db.notif.payNeededBody', { amount: m[1], defaultValue: body })
  m = body.match(/^Rs (\S+) released for (\S+)$/)
  if (m) return i18n.t('db.notif.payoutBody', { amount: m[1], receipt: m[2], defaultValue: body })
  m = body.match(/^The deal (\S+) was cancelled$/)
  if (m) return i18n.t('db.notif.cancelledBody', { receipt: m[1], defaultValue: body })
  m = body.match(/^Rs (\S+) added\. New balance Rs (\S+) \(receipt (\S+)\)$/)
  if (m) return i18n.t('db.notif.walletTopupBody', { amount: m[1], balance: m[2], receipt: m[3], defaultValue: body })
  m = body.match(/^Your wallet balance is Rs (\S+)\. Add funds to keep bidding smoothly\.$/)
  if (m) return i18n.t('db.notif.lowBalBody', { balance: m[1], defaultValue: body })
  m = body.match(/^(.+) — code ([A-Z0-9-]+)$/)
  if (m) return i18n.t('db.notif.couponBody', { offer: tOfferTitle(m[1]), code: m[2], defaultValue: body })
  m = body.match(/^(ORD-\S+) — total Rs (\S+)$/)
  if (m) return i18n.t('db.notif.orderPlacedBody', { order: m[1], total: m[2], defaultValue: body })
  m = body.match(/^New top bid on (.+): Rs (\S+)\/(\S+)$/)
  if (m) return i18n.t('db.notif.outbidBody', { crop: trCropEn(m[1]), price: m[2], unit: trUnit(m[3]), defaultValue: body })
  m = body.match(/^(.+) was sold at Rs (\S+)\/(\S+)$/)
  if (m) return i18n.t('db.notif.soldOtherBody', { crop: trCropEn(m[1]), price: m[2], unit: trUnit(m[3]), defaultValue: body })
  m = body.match(/^(.+): (\S+) (\S+) at Rs (\S+)\/(\S+) = Rs (\S+)$/)
  if (m) return i18n.t('db.notif.acceptedBody', { crop: trCropEn(m[1]), qty: m[2], unit: trUnit(m[3]), price: m[4], total: m[6], defaultValue: body })
  m = body.match(/^(.+) — (\S+) (\S+) \((placed|raised)\)$/)
  if (m) return i18n.t('db.notif.newBidBody', { crop: trCropEn(m[1]), qty: m[2], unit: trUnit(m[3]), event: i18n.t(`db.notif.event_${m[4]}`, { defaultValue: m[4] }), defaultValue: body })
  return body
}
