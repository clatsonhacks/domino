/**
 * SYNTHETIC FIXTURE for isolated component development (/dev/tiles and tests) only.
 * Never rendered as real data: pages read the API exclusively. Shape derived from a local
 * simulation run; ids and topic are deliberately fake (topic 0.0.0).
 */
import type { ChainView } from "@/lib/types";

export const FIXTURE_CHAIN: ChainView = {
  "chainId": "fixture-macro",
  "title": "FIXTURE · Rates shock → dollar → BTC → HBAR",
  "topicId": "0.0.0",
  "specHash": "2f49a2302801144f3cf89ef738911556547667bd2a49e57c31b76f2cf492cdce",
  "commitDeadline": "2026-12-05T08:48:00.000Z",
  "phase": "graded",
  "spec": {
    "id": "fixture-macro",
    "title": "FIXTURE · Rates shock → dollar → BTC → HBAR",
    "commitDeadline": "2026-12-05T08:48:00.000Z",
    "nodes": [
      {
        "id": "us2y_up",
        "label": "US 2Y yield up ≥ 1bp",
        "parent": null,
        "linkType": "root:us2y",
        "source": {
          "kind": "pyth_move",
          "feedId": "0x7d01ec0cb9d38918cd497f97b24cb6cea5552993f5da05863886e6a2d33ee0aa",
          "symbol": "InterestRate.US2Y",
          "direction": "up",
          "threshold": {
            "unit": "abs",
            "value": 0.01
          },
          "maxConfidenceRatio": 0.005
        },
        "window": {
          "start": "2026-12-05T08:48:00.000Z",
          "end": "2026-12-05T08:50:00.000Z"
        }
      },
      {
        "id": "dxy_up",
        "label": "Dollar index up ≥ 0.03%",
        "parent": "us2y_up",
        "linkType": "us2y->dxy",
        "source": {
          "kind": "pyth_move",
          "feedId": "0x710afe0041a07156bfd71971160c78a326bf8121403e0d4e140d06bea0353b7f",
          "symbol": "FX.USDXY",
          "direction": "up",
          "threshold": {
            "unit": "pct",
            "value": 0.03
          },
          "maxConfidenceRatio": 0.005
        },
        "window": {
          "start": "2026-12-05T08:50:00.000Z",
          "end": "2026-12-05T08:52:00.000Z"
        }
      },
      {
        "id": "btc_down",
        "label": "BTC down ≥ 0.1%",
        "parent": "dxy_up",
        "linkType": "dxy->btc",
        "source": {
          "kind": "pyth_move",
          "feedId": "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
          "symbol": "Crypto.BTC/USD",
          "direction": "down",
          "threshold": {
            "unit": "pct",
            "value": 0.1
          },
          "maxConfidenceRatio": 0.005
        },
        "window": {
          "start": "2026-12-05T08:52:00.000Z",
          "end": "2026-12-05T08:54:00.000Z"
        }
      },
      {
        "id": "hbar_down",
        "label": "HBAR down ≥ 0.2%",
        "parent": "btc_down",
        "linkType": "btc->hbar",
        "source": {
          "kind": "pyth_move",
          "feedId": "0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd",
          "symbol": "Crypto.HBAR/USD",
          "direction": "down",
          "threshold": {
            "unit": "pct",
            "value": 0.2
          },
          "maxConfidenceRatio": 0.005
        },
        "window": {
          "start": "2026-12-05T08:54:00.000Z",
          "end": "2026-12-05T08:56:00.000Z"
        }
      }
    ]
  },
  "nodes": [
    {
      "id": "us2y_up",
      "label": "US 2Y yield up ≥ 1bp",
      "parent": null,
      "linkType": "root:us2y",
      "source": {
        "kind": "pyth_move",
        "feedId": "0x7d01ec0cb9d38918cd497f97b24cb6cea5552993f5da05863886e6a2d33ee0aa",
        "symbol": "InterestRate.US2Y",
        "direction": "up",
        "threshold": {
          "unit": "abs",
          "value": 0.01
        },
        "maxConfidenceRatio": 0.005
      },
      "window": {
        "start": "2026-12-05T08:48:00.000Z",
        "end": "2026-12-05T08:50:00.000Z"
      },
      "status": "resolved",
      "outcome": true,
      "detail": "change 0.036969 vs up 0.01",
      "resolutionSeq": 12,
      "evidence": [
        {
          "price": 3.84739634,
          "publishTime": 1796460480,
          "source": "pyth:InterestRate.US2Y",
          "updateHash": "12009575b6dea52b8cc3c39c0c1aa092a247f1cf3d98efa0e7ad8cfef7674d2f"
        },
        {
          "price": 3.88436529,
          "publishTime": 1796460600,
          "source": "pyth:InterestRate.US2Y",
          "updateHash": "f9dfd7b97719ffa1fb8957316859ca64aa251205ef641d0f4a4093c2b5743fe2"
        }
      ]
    },
    {
      "id": "dxy_up",
      "label": "Dollar index up ≥ 0.03%",
      "parent": "us2y_up",
      "linkType": "us2y->dxy",
      "source": {
        "kind": "pyth_move",
        "feedId": "0x710afe0041a07156bfd71971160c78a326bf8121403e0d4e140d06bea0353b7f",
        "symbol": "FX.USDXY",
        "direction": "up",
        "threshold": {
          "unit": "pct",
          "value": 0.03
        },
        "maxConfidenceRatio": 0.005
      },
      "window": {
        "start": "2026-12-05T08:50:00.000Z",
        "end": "2026-12-05T08:52:00.000Z"
      },
      "status": "resolved",
      "outcome": true,
      "detail": "return 0.2295% vs up 0.0300%",
      "resolutionSeq": 13,
      "evidence": [
        {
          "price": 99.43681426,
          "publishTime": 1796460600,
          "source": "pyth:FX.USDXY",
          "updateHash": "228d5cf220e0530f2bc3412c34f9ed459c9ba38ff3c6c90c2b13214bf6fd3fbb"
        },
        {
          "price": 99.66505833000001,
          "publishTime": 1796460720,
          "source": "pyth:FX.USDXY",
          "updateHash": "bed17562266780a26b479b361cfa9c8735bd41b4e3dd99d6aad3875ebd32c4d4"
        }
      ]
    },
    {
      "id": "btc_down",
      "label": "BTC down ≥ 0.1%",
      "parent": "dxy_up",
      "linkType": "dxy->btc",
      "source": {
        "kind": "pyth_move",
        "feedId": "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
        "symbol": "Crypto.BTC/USD",
        "direction": "down",
        "threshold": {
          "unit": "pct",
          "value": 0.1
        },
        "maxConfidenceRatio": 0.005
      },
      "window": {
        "start": "2026-12-05T08:52:00.000Z",
        "end": "2026-12-05T08:54:00.000Z"
      },
      "status": "resolved",
      "outcome": true,
      "detail": "return -0.7732% vs down 0.1000%",
      "resolutionSeq": 14,
      "evidence": [
        {
          "price": 96187.68563782,
          "publishTime": 1796460720,
          "source": "pyth:Crypto.BTC/USD",
          "updateHash": "c658b3775af2c4bbf92a041b4878bb6a1e9a259480e692ce6a0d9e6fbe3cc35f"
        },
        {
          "price": 95444.0032513,
          "publishTime": 1796460840,
          "source": "pyth:Crypto.BTC/USD",
          "updateHash": "b59ab8e48d98c5048506b2046d8aa51f5ecb79d60839d0c4e35f3a87a2e32f26"
        }
      ]
    },
    {
      "id": "hbar_down",
      "label": "HBAR down ≥ 0.2%",
      "parent": "btc_down",
      "linkType": "btc->hbar",
      "source": {
        "kind": "pyth_move",
        "feedId": "0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd",
        "symbol": "Crypto.HBAR/USD",
        "direction": "down",
        "threshold": {
          "unit": "pct",
          "value": 0.2
        },
        "maxConfidenceRatio": 0.005
      },
      "window": {
        "start": "2026-12-05T08:54:00.000Z",
        "end": "2026-12-05T08:56:00.000Z"
      },
      "status": "resolved",
      "outcome": true,
      "detail": "return -1.7308% vs down 0.2000%",
      "resolutionSeq": 15,
      "evidence": [
        {
          "price": 0.21101505,
          "publishTime": 1796460840,
          "source": "pyth:Crypto.HBAR/USD",
          "updateHash": "c3e5d55b7375aa8c8ba9eae5cb2f37217b6bbd4e8bb6a74797d612a355c70c07"
        },
        {
          "price": 0.20736288,
          "publishTime": 1796460960,
          "source": "pyth:Crypto.HBAR/USD",
          "updateHash": "c3eb35831049b8fde9369421a27c7a430338acae034b06756159b3a87ea13ca2"
        }
      ]
    }
  ],
  "agents": [
    {
      "agentId": "baseline",
      "name": "Baseline",
      "role": "baseline",
      "commitSeq": 2,
      "commitHash": "d38cb1bc353887b8d7a769e86f246a7caf1976be04cc49377aa5ef66b69a00a4",
      "revealed": true,
      "forecast": {
        "agentId": "baseline",
        "chainId": "sim-macro-202612050848",
        "links": {
          "btc_down": {
            "pGivenNotParent": 0.225,
            "pGivenParent": 0.6588235294117647
          },
          "dxy_up": {
            "pGivenNotParent": 0.09016393442622951,
            "pGivenParent": 0.891566265060241
          },
          "hbar_down": {
            "pGivenNotParent": 0.11475409836065574,
            "pGivenParent": 0.8072289156626506
          }
        },
        "rationale": {
          "us2y_up": "Empirical rates from 201 replays of this chain's rules over Pyth history (step 60s)."
        },
        "root": {
          "p": 0.4039408866995074
        }
      },
      "links": [],
      "totalSkill": 0,
      "payouts": []
    },
    {
      "agentId": "policy-hawk",
      "name": "Policy",
      "role": "specialist",
      "commitSeq": 3,
      "commitHash": "8d6ed7b08c316c5739bfa6e2370eafea1fd8c70385509cdfd369f2049a82867d",
      "revealed": true,
      "forecast": {
        "agentId": "policy-hawk",
        "chainId": "sim-macro-202612050848",
        "links": {
          "btc_down": {
            "pGivenNotParent": 0.3242050983200211,
            "pGivenParent": 0.568762699388669
          },
          "dxy_up": {
            "pGivenNotParent": 0.18042687078683767,
            "pGivenParent": 0.758071047710634
          },
          "hbar_down": {
            "pGivenNotParent": 0.25122050749788183,
            "pGivenParent": 0.6998311461030398
          }
        },
        "rationale": {
          "btc_down": "Empirical 66% vs 23%; believes 50% of the gap. Pulled toward the empirical rate after critique.",
          "dxy_up": "Empirical 89% vs 9%; believes 50% of the gap. Pulled toward the empirical rate after critique.",
          "hbar_down": "Empirical 81% vs 11%; believes 50% of the gap. Pulled toward the empirical rate after critique.",
          "summary": "Simulated Policy agent: under-reacts to links, leans on the root's base rate.",
          "us2y_up": "Base rate 40%; under-reacts to links, leans on the root's base rate. Revised toward base rate after critique."
        },
        "root": {
          "p": 0.42802353400036813
        }
      },
      "links": [
        {
          "nodeId": "us2y_up",
          "linkType": "root:us2y",
          "logScore": -0.8485770989298455,
          "skill": 0.0579096328476888,
          "probabilityOfOutcome": 0.42802353400036813
        },
        {
          "nodeId": "dxy_up",
          "linkType": "us2y->dxy",
          "logScore": -0.2769781672432301,
          "skill": -0.16220265265080192,
          "probabilityOfOutcome": 0.758071047710634
        },
        {
          "nodeId": "btc_down",
          "linkType": "dxy->btc",
          "logScore": -0.5642919803707943,
          "skill": -0.14699241461562707,
          "probabilityOfOutcome": 0.568762699388669
        },
        {
          "nodeId": "hbar_down",
          "linkType": "btc->hbar",
          "logScore": -0.3569161928897209,
          "skill": -0.14276820448408906,
          "probabilityOfOutcome": 0.6998311461030398
        }
      ],
      "totalSkill": -0.39405363890282924,
      "grade": {
        "seq": 16,
        "rewardUnits": "0"
      },
      "payouts": []
    }
  ],
  "consensus": {
    "source": "revealed",
    "forecast": {
      "chainId": "sim-macro-202612050848",
      "agentId": "consensus",
      "root": {
        "p": 0.41217465219536015
      },
      "links": {
        "dxy_up": {
          "pGivenParent": 0.8771576560036145,
          "pGivenNotParent": 0.09940914130826328
        },
        "btc_down": {
          "pGivenParent": 0.6747301856207514,
          "pGivenNotParent": 0.2555652725416066
        },
        "hbar_down": {
          "pGivenParent": 0.7982477078401733,
          "pGivenNotParent": 0.10062178883124458
        }
      }
    },
    "frames": [
      {
        "afterSeq": null,
        "outcomes": {},
        "probabilities": {
          "us2y_up": 0.41217465219536015,
          "dxy_up": 0.41997736484827763,
          "btc_down": 0.4316050481734432,
          "hbar_down": 0.4017206572121358
        }
      },
      {
        "afterSeq": 12,
        "outcomes": {
          "us2y_up": true
        },
        "probabilities": {
          "us2y_up": 1,
          "dxy_up": 0.8771576560036145,
          "btc_down": 0.6232389851770681,
          "hbar_down": 0.5354094586275888
        }
      },
      {
        "afterSeq": 13,
        "outcomes": {
          "us2y_up": true,
          "dxy_up": true
        },
        "probabilities": {
          "us2y_up": 1,
          "dxy_up": 1,
          "btc_down": 0.6747301856207514,
          "hbar_down": 0.5713310546579864
        }
      },
      {
        "afterSeq": 14,
        "outcomes": {
          "us2y_up": true,
          "dxy_up": true,
          "btc_down": true
        },
        "probabilities": {
          "us2y_up": 1,
          "dxy_up": 1,
          "btc_down": 1,
          "hbar_down": 0.7982477078401733
        }
      },
      {
        "afterSeq": 15,
        "outcomes": {
          "us2y_up": true,
          "dxy_up": true,
          "btc_down": true,
          "hbar_down": true
        },
        "probabilities": {
          "us2y_up": 1,
          "dxy_up": 1,
          "btc_down": 1,
          "hbar_down": 1
        }
      }
    ]
  },
  "trades": [],
  "timeline": [
    {
      "seq": 1,
      "ts": "1796460180.000000027",
      "tsMs": 1796460180000,
      "payer": "0.0.1001",
      "type": "register",
      "summary": "chain registered (spec 2f49a23028…)"
    },
    {
      "seq": 2,
      "ts": "1796460360.000000028",
      "tsMs": 1796460360000,
      "payer": "0.0.1001",
      "type": "commit",
      "agentId": "baseline",
      "summary": "baseline committed d38cb1bc3538…"
    },
    {
      "seq": 3,
      "ts": "1796460360.000000029",
      "tsMs": 1796460360000,
      "payer": "0.0.2001",
      "type": "commit",
      "agentId": "policy-hawk",
      "summary": "policy-hawk committed 8d6ed7b08c31…"
    },
    {
      "seq": 7,
      "ts": "1796460645.000000033",
      "tsMs": 1796460645000,
      "payer": "0.0.1001",
      "type": "reveal",
      "agentId": "baseline",
      "summary": "baseline revealed"
    },
    {
      "seq": 10,
      "ts": "1796460645.000000036",
      "tsMs": 1796460645000,
      "payer": "0.0.2001",
      "type": "reveal",
      "agentId": "policy-hawk",
      "summary": "policy-hawk revealed"
    },
    {
      "seq": 12,
      "ts": "1796460645.000000038",
      "tsMs": 1796460645000,
      "payer": "0.0.1002",
      "type": "resolution",
      "nodeId": "us2y_up",
      "summary": "us2y_up HAPPENED: change 0.036969 vs up 0.01"
    },
    {
      "seq": 13,
      "ts": "1796460765.000000039",
      "tsMs": 1796460765000,
      "payer": "0.0.1002",
      "type": "resolution",
      "nodeId": "dxy_up",
      "summary": "dxy_up HAPPENED: return 0.2295% vs up 0.0300%"
    },
    {
      "seq": 14,
      "ts": "1796460885.000000040",
      "tsMs": 1796460885000,
      "payer": "0.0.1002",
      "type": "resolution",
      "nodeId": "btc_down",
      "summary": "btc_down HAPPENED: return -0.7732% vs down 0.1000%"
    },
    {
      "seq": 15,
      "ts": "1796461005.000000041",
      "tsMs": 1796461005000,
      "payer": "0.0.1002",
      "type": "resolution",
      "nodeId": "hbar_down",
      "summary": "hbar_down HAPPENED: return -1.7308% vs down 0.2000%"
    },
    {
      "seq": 16,
      "ts": "1796461005.000000042",
      "tsMs": 1796461005000,
      "payer": "0.0.1003",
      "type": "grade",
      "agentId": "policy-hawk",
      "summary": "policy-hawk graded: reward 0"
    }
  ],
  "rejected": []
};
