/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/oath.json`.
 */
export type Oath = {
  "address": "2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy",
  "metadata": {
    "name": "oath",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Spending limits an AI agent cannot get around."
  },
  "instructions": [
    {
      "name": "closeOath",
      "docs": [
        "Reclaim the rent of an ended oath."
      ],
      "discriminator": [
        182,
        23,
        110,
        114,
        79,
        79,
        45,
        12
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "createOath",
      "docs": [
        "Create an oath. Both the user and the agent must sign."
      ],
      "discriminator": [
        18,
        53,
        143,
        138,
        106,
        66,
        255,
        195
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true
        },
        {
          "name": "agent",
          "writable": true,
          "signer": true
        },
        {
          "name": "oath",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  97,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "account",
                "path": "agent"
              },
              {
                "kind": "arg",
                "path": "args.oath_id"
              }
            ]
          }
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "config",
          "docs": [
            "be skipped; read with `load_if_initialized`."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "agentProfile",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "agent"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createOathArgs"
            }
          }
        }
      ]
    },
    {
      "name": "delegateOath",
      "docs": [
        "Give a sub-agent a narrower oath, with its budget taken from this one."
      ],
      "discriminator": [
        252,
        81,
        175,
        113,
        49,
        253,
        50,
        67
      ],
      "accounts": [
        {
          "name": "delegator",
          "docs": [
            "The parent oath's agent, who is the `user` of the new oath."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "subAgent",
          "docs": [
            "Puts up the new oath's stake."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "parentOath",
          "writable": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "childOath",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  97,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "delegator"
              },
              {
                "kind": "account",
                "path": "subAgent"
              },
              {
                "kind": "arg",
                "path": "args.oath_id"
              }
            ]
          }
        },
        {
          "name": "childStakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "childOath"
              }
            ]
          }
        },
        {
          "name": "agentProfile",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "subAgent"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createOathArgs"
            }
          }
        },
        {
          "name": "domainsProof",
          "type": {
            "vec": {
              "array": [
                "u8",
                32
              ]
            }
          }
        }
      ]
    },
    {
      "name": "expireOath",
      "docs": [
        "Return the stake once the oath has expired and the claim window has",
        "passed. Permissionless."
      ],
      "discriminator": [
        229,
        207,
        133,
        102,
        85,
        31,
        242,
        161
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "agent",
          "writable": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "extendOath",
      "docs": [
        "The user raises caps, extends expiry or adds recipients. Root oaths only."
      ],
      "discriminator": [
        42,
        250,
        213,
        156,
        204,
        76,
        250,
        245
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "agent",
          "docs": [
            "Only needed to move the end: the agent's stake waits until then."
          ],
          "signer": true,
          "optional": true
        },
        {
          "name": "oath",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "extendOathArgs"
            }
          }
        }
      ]
    },
    {
      "name": "fulfillOath",
      "docs": [
        "The user confirms the job is done. The stake returns to the agent."
      ],
      "discriminator": [
        182,
        44,
        204,
        190,
        123,
        246,
        104,
        14
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "agent",
          "writable": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "agentProfile",
          "docs": [
            "left off its record; updated only if it was registered."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath.agent",
                "account": "oath"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initializeConfig",
      "docs": [
        "Set the judge, keeper fee and minimum stake. Upgrade authority only."
      ],
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "programData",
          "docs": [
            "address is derived from the program id, so it cannot be swapped."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  22,
                  3,
                  62,
                  86,
                  189,
                  181,
                  202,
                  175,
                  137,
                  34,
                  43,
                  60,
                  9,
                  157,
                  166,
                  152,
                  225,
                  62,
                  49,
                  141,
                  105,
                  235,
                  32,
                  146,
                  82,
                  46,
                  126,
                  100,
                  99,
                  7,
                  59,
                  112
                ]
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                168,
                246,
                145,
                78,
                136,
                161,
                176,
                226,
                16,
                21,
                62,
                247,
                99,
                174,
                43,
                0,
                194,
                185,
                61,
                22,
                193,
                36,
                210,
                192,
                83,
                122,
                16,
                4,
                128,
                0,
                0
              ]
            }
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "initializeConfigArgs"
            }
          }
        }
      ]
    },
    {
      "name": "pay",
      "docs": [
        "Pay an allowed recipient from the purse."
      ],
      "discriminator": [
        119,
        18,
        216,
        65,
        192,
        117,
        122,
        220
      ],
      "accounts": [
        {
          "name": "agent",
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "purse",
          "writable": true
        },
        {
          "name": "mint"
        },
        {
          "name": "recipientToken",
          "docs": [
            "The account being paid. Its owner must be on the oath's recipient list."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "payArgs"
            }
          }
        }
      ]
    },
    {
      "name": "recordAction",
      "docs": [
        "Declare an action the chain cannot perform, such as an API call. Moves",
        "no money. Reverts if the oath does not allow it."
      ],
      "discriminator": [
        153,
        153,
        235,
        171,
        52,
        54,
        196,
        145
      ],
      "accounts": [
        {
          "name": "agent",
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "recordActionArgs"
            }
          }
        }
      ]
    },
    {
      "name": "recordActionWithReceipt",
      "docs": [
        "`record_action` plus an `ActionReceipt` account other programs can read."
      ],
      "discriminator": [
        151,
        64,
        125,
        0,
        216,
        235,
        218,
        141
      ],
      "accounts": [
        {
          "name": "agent",
          "writable": true,
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "receipt",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  99,
                  101,
                  105,
                  112,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              },
              {
                "kind": "arg",
                "path": "args.expected_seq"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "recordActionWithReceiptArgs"
            }
          }
        }
      ]
    },
    {
      "name": "registerAgent",
      "docs": [
        "Register or update an agent's public name and record."
      ],
      "discriminator": [
        135,
        157,
        66,
        195,
        2,
        113,
        175,
        30
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "agent",
          "signer": true
        },
        {
          "name": "agentProfile",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "agent"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "registerAgentArgs"
            }
          }
        }
      ]
    },
    {
      "name": "revokeOath",
      "docs": [
        "The user ends the oath now. The stake returns to the agent."
      ],
      "discriminator": [
        29,
        115,
        17,
        59,
        16,
        58,
        93,
        242
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "agent",
          "docs": [
            "`has_one = agent` on the oath account."
          ],
          "writable": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "agentProfile",
          "docs": [
            "left off its record; updated only if it was registered."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath.agent",
                "account": "oath"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "settleDelegation",
      "docs": [
        "Return a finished sub-oath's unspent budget to its parent. Permissionless."
      ],
      "discriminator": [
        179,
        212,
        57,
        132,
        185,
        243,
        133,
        89
      ],
      "accounts": [
        {
          "name": "parentOath",
          "writable": true
        },
        {
          "name": "childOath",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "slash",
      "docs": [
        "Carry out the judge's signed ruling on the agent's stake. Permissionless."
      ],
      "discriminator": [
        204,
        141,
        18,
        161,
        8,
        177,
        92,
        142
      ],
      "accounts": [
        {
          "name": "slasher",
          "writable": true,
          "signer": true
        },
        {
          "name": "oath",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "agent",
          "writable": true,
          "relations": [
            "oath"
          ]
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath"
              }
            ]
          }
        },
        {
          "name": "instructionsSysvar",
          "docs": [
            "caller cannot substitute a crafted account."
          ],
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "agentProfile",
          "docs": [
            "left off its record; updated only if it was registered."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "oath.agent",
                "account": "oath"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "slashArgs"
            }
          }
        }
      ]
    },
    {
      "name": "updateConfig",
      "docs": [
        "Change the config. Config authority only."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "updateConfigArgs"
            }
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "actionReceipt",
      "discriminator": [
        52,
        35,
        16,
        111,
        195,
        40,
        16,
        69
      ]
    },
    {
      "name": "agentProfile",
      "discriminator": [
        60,
        227,
        42,
        24,
        0,
        87,
        86,
        205
      ]
    },
    {
      "name": "oath",
      "discriminator": [
        222,
        97,
        48,
        50,
        185,
        60,
        175,
        24
      ]
    },
    {
      "name": "protocolConfig",
      "discriminator": [
        207,
        91,
        250,
        28,
        152,
        179,
        215,
        209
      ]
    }
  ],
  "events": [
    {
      "name": "actionReceiptCreated",
      "discriminator": [
        212,
        161,
        183,
        5,
        190,
        238,
        116,
        145
      ]
    },
    {
      "name": "actionRecorded",
      "discriminator": [
        115,
        16,
        23,
        116,
        227,
        176,
        247,
        96
      ]
    },
    {
      "name": "agentRegistered",
      "discriminator": [
        191,
        78,
        217,
        54,
        232,
        100,
        189,
        85
      ]
    },
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "delegationSettled",
      "discriminator": [
        118,
        156,
        81,
        237,
        111,
        131,
        217,
        120
      ]
    },
    {
      "name": "oathClosed",
      "discriminator": [
        215,
        66,
        54,
        178,
        95,
        178,
        153,
        62
      ]
    },
    {
      "name": "oathCreated",
      "discriminator": [
        165,
        157,
        51,
        209,
        94,
        123,
        115,
        117
      ]
    },
    {
      "name": "oathDelegated",
      "discriminator": [
        40,
        208,
        50,
        207,
        12,
        245,
        226,
        176
      ]
    },
    {
      "name": "oathExpiredEvent",
      "discriminator": [
        121,
        199,
        165,
        199,
        54,
        234,
        188,
        46
      ]
    },
    {
      "name": "oathExtended",
      "discriminator": [
        185,
        147,
        151,
        255,
        129,
        47,
        107,
        90
      ]
    },
    {
      "name": "oathFulfilled",
      "discriminator": [
        207,
        19,
        109,
        61,
        88,
        183,
        131,
        232
      ]
    },
    {
      "name": "oathRevoked",
      "discriminator": [
        192,
        8,
        224,
        244,
        77,
        60,
        6,
        159
      ]
    },
    {
      "name": "oathSlashed",
      "discriminator": [
        23,
        151,
        200,
        36,
        91,
        63,
        52,
        44
      ]
    },
    {
      "name": "paymentMade",
      "discriminator": [
        227,
        251,
        123,
        16,
        133,
        220,
        83,
        242
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorizedActionType",
      "msg": "Action type is not in this oath's allowed list."
    },
    {
      "code": 6001,
      "name": "recipientNotAllowed",
      "msg": "Recipient is not on this oath's list."
    },
    {
      "code": 6002,
      "name": "perTxCapExceeded",
      "msg": "Requested amount exceeds the per-transaction cap."
    },
    {
      "code": 6003,
      "name": "spendCapExceeded",
      "msg": "Cumulative spend would exceed this oath's spend cap."
    },
    {
      "code": 6004,
      "name": "oathExpired",
      "msg": "Oath has expired."
    },
    {
      "code": 6005,
      "name": "oathNotActive",
      "msg": "Oath is not active."
    },
    {
      "code": 6006,
      "name": "oathNotExpired",
      "msg": "Oath has not yet expired."
    },
    {
      "code": 6007,
      "name": "zeroStake",
      "msg": "Stake amount must be greater than zero."
    },
    {
      "code": 6008,
      "name": "invalidCaps",
      "msg": "Per-tx cap cannot exceed spend cap."
    },
    {
      "code": 6009,
      "name": "expiryInPast",
      "msg": "Expiry must be in the future."
    },
    {
      "code": 6010,
      "name": "tooManyActionTypes",
      "msg": "Too many allowed action types (max 8)."
    },
    {
      "code": 6011,
      "name": "tooManyRecipients",
      "msg": "Too many allowed recipients (max 16)."
    },
    {
      "code": 6012,
      "name": "purposeUriTooLong",
      "msg": "Purpose URI exceeds maximum length."
    },
    {
      "code": 6013,
      "name": "invalidSlashProof",
      "msg": "Slash proof is invalid or not signed by the oracle."
    },
    {
      "code": 6014,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow."
    },
    {
      "code": 6015,
      "name": "zeroAmount",
      "msg": "Action amount must be greater than zero."
    },
    {
      "code": 6016,
      "name": "emptyAllowlist",
      "msg": "Allowlists must contain at least one entry."
    },
    {
      "code": 6017,
      "name": "duplicateAllowlistEntry",
      "msg": "Allowlists must not contain duplicate entries."
    },
    {
      "code": 6018,
      "name": "unauthorizedSigner",
      "msg": "Signer is not authorized for this account."
    },
    {
      "code": 6019,
      "name": "protocolPaused",
      "msg": "Protocol is currently paused."
    },
    {
      "code": 6020,
      "name": "stakeBelowMinimum",
      "msg": "Stake amount is below the protocol minimum."
    },
    {
      "code": 6021,
      "name": "invalidDomainProof",
      "msg": "Domain Merkle proof does not match allowed_domains_hash."
    },
    {
      "code": 6022,
      "name": "domainTooLong",
      "msg": "Domain exceeds maximum length."
    },
    {
      "code": 6023,
      "name": "merkleProofTooDeep",
      "msg": "Merkle proof exceeds maximum depth."
    },
    {
      "code": 6024,
      "name": "invalidExtension",
      "msg": "An extension can only raise limits, and must change something."
    },
    {
      "code": 6025,
      "name": "delegationScopeExceeded",
      "msg": "Delegated sub-oath exceeds parent oath scope, budget, or expiry."
    },
    {
      "code": 6026,
      "name": "delegationDepthExceeded",
      "msg": "Delegation depth exceeds protocol maximum."
    },
    {
      "code": 6027,
      "name": "oathNotTerminal",
      "msg": "Oath must be in a terminal state before closing."
    },
    {
      "code": 6028,
      "name": "agentNameTooLong",
      "msg": "Agent name exceeds maximum length."
    },
    {
      "code": 6029,
      "name": "metadataUriTooLong",
      "msg": "Metadata URI exceeds maximum length."
    },
    {
      "code": 6030,
      "name": "keeperFeeTooHigh",
      "msg": "Keeper fee exceeds protocol maximum."
    },
    {
      "code": 6031,
      "name": "invalidReceiptSequence",
      "msg": "Receipt sequence number does not match oath.action_count + 1."
    },
    {
      "code": 6032,
      "name": "claimWindowOpen",
      "msg": "Stake cannot be returned until the claim window after expiry has passed."
    },
    {
      "code": 6033,
      "name": "delegatedOath",
      "msg": "A delegated oath cannot be extended; its limits come from its parent."
    },
    {
      "code": 6034,
      "name": "notUpgradeAuthority",
      "msg": "Only the program's upgrade authority can initialize the config."
    },
    {
      "code": 6035,
      "name": "brokenDelegationChain",
      "msg": "Pass every oath above this one: its parent, then that oath's parent, up to the root."
    },
    {
      "code": 6036,
      "name": "wrongPurseOwner",
      "msg": "The purse must be a token account owned by the user who signed the root oath."
    },
    {
      "code": 6037,
      "name": "purseNotApproved",
      "msg": "The user has not approved this oath to spend from the purse."
    },
    {
      "code": 6038,
      "name": "parentOathInactive",
      "msg": "An oath above this one is no longer active."
    },
    {
      "code": 6039,
      "name": "invalidSlashAmount",
      "msg": "Slash amount must be positive and no larger than the stake."
    },
    {
      "code": 6040,
      "name": "delegationStillActive",
      "msg": "The delegated oath is still active, so its budget cannot be settled yet."
    },
    {
      "code": 6041,
      "name": "claimWindowClosed",
      "msg": "The judge's time to rule on this oath is over."
    },
    {
      "code": 6042,
      "name": "expiryTooFar",
      "msg": "An oath can last at most 366 days from now."
    },
    {
      "code": 6043,
      "name": "idNotCurrent",
      "msg": "An oath's id must be the current time in milliseconds."
    },
    {
      "code": 6044,
      "name": "tooSoonToClose",
      "msg": "Too early. An oath can be closed about an hour after it was made."
    },
    {
      "code": 6045,
      "name": "agentIsUser",
      "msg": "The agent needs a key of its own. The user's key can move the user's money."
    }
  ],
  "types": [
    {
      "name": "actionReceipt",
      "docs": [
        "Immutable on-chain proof of a pre-committed agent action.",
        "",
        "PDA seeds: [\"receipt\", oath_pubkey, seq (u32 LE)].",
        "Enables downstream Solana programs and CPI callers to verify an",
        "agent's authorized action with a single account read."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "seq",
            "type": "u32"
          },
          {
            "name": "actionType",
            "type": {
              "defined": {
                "name": "actionType"
              }
            }
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "domainHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "recordedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "actionReceiptCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "receipt",
            "type": "pubkey"
          },
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "seq",
            "type": "u32"
          },
          {
            "name": "actionType",
            "type": {
              "defined": {
                "name": "actionType"
              }
            }
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "domainHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "actionRecorded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "seq",
            "type": "u32"
          },
          {
            "name": "actionType",
            "type": {
              "defined": {
                "name": "actionType"
              }
            }
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "spentAfter",
            "type": "u64"
          },
          {
            "name": "domainHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "actionType",
      "docs": [
        "What an agent may do. `Delegate` lets it hire sub-agents, so an oath without",
        "it cannot have any below it."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "payment"
          },
          {
            "name": "dataRead"
          },
          {
            "name": "apiCall"
          },
          {
            "name": "tokenTransfer"
          },
          {
            "name": "signature"
          },
          {
            "name": "multimodalInput"
          },
          {
            "name": "delegate"
          }
        ]
      }
    },
    {
      "name": "agentProfile",
      "docs": [
        "An agent's public name and how its oaths ended.",
        "",
        "Nothing here proves an agent is good: one person can hold both keys of an",
        "oath and fulfill it. Only the bad counts cost something to get rid of.",
        "",
        "PDA seeds: [\"agent\", agent_pubkey]."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "metadataUri",
            "type": "string"
          },
          {
            "name": "oathsCreated",
            "type": "u64"
          },
          {
            "name": "oathsFulfilled",
            "type": "u64"
          },
          {
            "name": "oathsSlashed",
            "type": "u64"
          },
          {
            "name": "oathsRevoked",
            "type": "u64"
          },
          {
            "name": "totalStakeLamports",
            "type": "u64"
          },
          {
            "name": "totalSlashedLamports",
            "type": "u64"
          },
          {
            "name": "totalActionsRecorded",
            "type": "u64"
          },
          {
            "name": "registeredAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "agentRegistered",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "metadataUri",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "oraclePubkey",
            "type": "pubkey"
          },
          {
            "name": "keeperFeeLamports",
            "type": "u64"
          },
          {
            "name": "minStakeLamports",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "createOathArgs",
      "docs": [
        "Arguments for `create_oath`, packaged into a struct so instruction",
        "introspection (and the generated IDL) stays clean."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oathId",
            "type": "u64"
          },
          {
            "name": "purposeHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "purposeUri",
            "type": "string"
          },
          {
            "name": "spendCap",
            "type": "u64"
          },
          {
            "name": "perTxCap",
            "type": "u64"
          },
          {
            "name": "stakeAmount",
            "type": "u64"
          },
          {
            "name": "allowedActionTypes",
            "type": {
              "vec": {
                "defined": {
                  "name": "actionType"
                }
              }
            }
          },
          {
            "name": "allowedRecipients",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "allowedDomainsHash",
            "docs": [
              "Merkle root of the allowed websites, or zero for no website limit."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiry",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "delegationSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "parentOath",
            "type": "pubkey"
          },
          {
            "name": "childOath",
            "type": "pubkey"
          },
          {
            "name": "returnedBudget",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "extendOathArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "newExpiry",
            "type": {
              "option": "i64"
            }
          },
          {
            "name": "newSpendCap",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "newPerTxCap",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "additionalRecipients",
            "type": {
              "vec": "pubkey"
            }
          }
        ]
      }
    },
    {
      "name": "initializeConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oraclePubkey",
            "type": "pubkey"
          },
          {
            "name": "keeperFeeLamports",
            "type": "u64"
          },
          {
            "name": "minStakeLamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oath",
      "docs": [
        "A signed, scoped, time-bound, stake-backed commitment by an agent.",
        "",
        "PDA seeds: [\"oath\", user_pubkey, agent_pubkey, oath_id (u64 LE)].",
        "Fields are only ever added at the end. Older accounts end in unused zero",
        "bytes, so they read as if the new field were zero."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "oathId",
            "type": "u64"
          },
          {
            "name": "purposeHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "purposeUri",
            "type": "string"
          },
          {
            "name": "spendCap",
            "type": "u64"
          },
          {
            "name": "spent",
            "type": "u64"
          },
          {
            "name": "perTxCap",
            "type": "u64"
          },
          {
            "name": "stakeAmount",
            "type": "u64"
          },
          {
            "name": "stakeVault",
            "type": "pubkey"
          },
          {
            "name": "allowedActionTypes",
            "type": {
              "vec": {
                "defined": {
                  "name": "actionType"
                }
              }
            }
          },
          {
            "name": "allowedRecipients",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "allowedDomainsHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiry",
            "type": "i64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "oathStatus"
              }
            }
          },
          {
            "name": "actionCount",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "keeperFee",
            "docs": [
              "What whoever settles this oath after expiry earns from the stake. Fixed",
              "when both sides sign, so raising the fee later changes nothing here."
            ],
            "type": "u64"
          },
          {
            "name": "parent",
            "docs": [
              "The oath this one was carved out of, or zero if a user signed it."
            ],
            "type": "pubkey"
          },
          {
            "name": "depth",
            "docs": [
              "How many oaths are above this one."
            ],
            "type": "u8"
          },
          {
            "name": "returned",
            "docs": [
              "How much of its unspent budget has gone back to its parent."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oathClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "oathCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "oathId",
            "type": "u64"
          },
          {
            "name": "spendCap",
            "type": "u64"
          },
          {
            "name": "perTxCap",
            "type": "u64"
          },
          {
            "name": "stakeAmount",
            "type": "u64"
          },
          {
            "name": "expiry",
            "type": "i64"
          },
          {
            "name": "purposeHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "oathDelegated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "parentOath",
            "type": "pubkey"
          },
          {
            "name": "childOath",
            "type": "pubkey"
          },
          {
            "name": "delegator",
            "type": "pubkey"
          },
          {
            "name": "subAgent",
            "type": "pubkey"
          },
          {
            "name": "depth",
            "type": "u8"
          },
          {
            "name": "spendCap",
            "type": "u64"
          },
          {
            "name": "expiry",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "oathExpiredEvent",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "returnedToAgent",
            "type": "u64"
          },
          {
            "name": "keeperFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oathExtended",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "newExpiry",
            "type": "i64"
          },
          {
            "name": "newSpendCap",
            "type": "u64"
          },
          {
            "name": "newPerTxCap",
            "type": "u64"
          },
          {
            "name": "recipientCount",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "oathFulfilled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "returnedToAgent",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oathRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "returnedToAgent",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "oathSlashed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "slasher",
            "type": "pubkey"
          },
          {
            "name": "awardedToUser",
            "type": "u64"
          },
          {
            "name": "returnedToAgent",
            "type": "u64"
          },
          {
            "name": "evidenceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "oathStatus",
      "docs": [
        "Lifecycle states of an oath.",
        "",
        "INVARIANT: transitions are one-way. Active -> {Revoked, Slashed,",
        "Fulfilled, Expired}. Terminal states never transition again."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "active"
          },
          {
            "name": "revoked"
          },
          {
            "name": "slashed"
          },
          {
            "name": "fulfilled"
          },
          {
            "name": "expired"
          }
        ]
      }
    },
    {
      "name": "payArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "domain",
            "docs": [
              "The website being paid. The agent states this and the chain cannot see",
              "whether it is true, so the recipient list is what protects the money."
            ],
            "type": "string"
          },
          {
            "name": "merkleProof",
            "type": {
              "vec": {
                "array": [
                  "u8",
                  32
                ]
              }
            }
          }
        ]
      }
    },
    {
      "name": "paymentMade",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
          },
          {
            "name": "rootOath",
            "type": "pubkey"
          },
          {
            "name": "seq",
            "type": "u32"
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "spentAfter",
            "type": "u64"
          },
          {
            "name": "domainHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "protocolConfig",
      "docs": [
        "The one settings account of this deployment. Its authority names the judge,",
        "sets the keeper fee and minimum stake for new oaths, and can pause them.",
        "",
        "PDA seeds: [\"config\"]."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "oraclePubkey",
            "type": "pubkey"
          },
          {
            "name": "keeperFeeLamports",
            "type": "u64"
          },
          {
            "name": "minStakeLamports",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "initializedAt",
            "docs": [
              "Part of every ruling, so one signed for this deployment is worth nothing",
              "on another that has the same program address and the same judge."
            ],
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "recordActionArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "actionType",
            "type": {
              "defined": {
                "name": "actionType"
              }
            }
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "domain",
            "docs": [
              "Bare domain for this action, for example `api.example.com`. May be",
              "empty when the oath has no website limit."
            ],
            "type": "string"
          },
          {
            "name": "merkleProof",
            "type": {
              "vec": {
                "array": [
                  "u8",
                  32
                ]
              }
            }
          }
        ]
      }
    },
    {
      "name": "recordActionWithReceiptArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "expectedSeq",
            "type": "u32"
          },
          {
            "name": "actionType",
            "type": {
              "defined": {
                "name": "actionType"
              }
            }
          },
          {
            "name": "recipient",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "domain",
            "type": "string"
          },
          {
            "name": "merkleProof",
            "type": {
              "vec": {
                "array": [
                  "u8",
                  32
                ]
              }
            }
          }
        ]
      }
    },
    {
      "name": "registerAgentArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "metadataUri",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "slashArgs",
      "docs": [
        "The judge (the config's oracle key) rules off chain and signs exactly what",
        "it awards. The caller puts an Ed25519 precompile instruction with that",
        "signature at index 0 of the transaction, and this handler reads it through",
        "the instructions sysvar.",
        "",
        "The program cannot see an off-chain violation. It enforces the ruling and",
        "its limits; whether the ruling is fair depends on the judge."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "amount",
            "docs": [
              "Lamports of stake awarded to the user. The rest returns to the agent."
            ],
            "type": "u64"
          },
          {
            "name": "evidenceHash",
            "docs": [
              "SHA-256 of the evidence the judge ruled on, so anyone can check it later."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "updateConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "newAuthority",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "oraclePubkey",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "keeperFeeLamports",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "minStakeLamports",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "paused",
            "type": {
              "option": "bool"
            }
          }
        ]
      }
    }
  ]
};
