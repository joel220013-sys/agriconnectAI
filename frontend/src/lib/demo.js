/** Sample listing made by scripts/demo_data.py. The database turns bidding off for these. */
export const isDemo = (listing) => (listing?.description || '').startsWith('[DEMO]')
