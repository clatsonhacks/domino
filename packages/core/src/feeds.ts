/**
 * Pyth price feed ids (from Hermes /v2/price_feeds).
 * Market hours: FX closes Fri 17:00 - Sun 17:00 ET; rates trade 02:30-17:00 ET on weekdays;
 * crypto trades 24/7. Chain windows must not cross a closed market.
 */
export const PYTH_FEEDS = {
  "FX.USDXY": "0x710afe0041a07156bfd71971160c78a326bf8121403e0d4e140d06bea0353b7f",
  "InterestRate.US2Y": "0x7d01ec0cb9d38918cd497f97b24cb6cea5552993f5da05863886e6a2d33ee0aa",
  "Metal.XAU/USD": "0x765d2ba906dbc32ca17cc11f5310a89e9ee1f6420508c63861f2f8ba4ee34bb2",
  "Crypto.BTC/USD": "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  "Crypto.HBAR/USD": "0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd",
} as const;

export type PythSymbol = keyof typeof PYTH_FEEDS;
