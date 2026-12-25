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
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "cascadeRevokeDelegated",
      "docs": [
        "Permissionless cascading revocation of a delegated sub-oath once its parent oath is inactive."
      ],
      "discriminator": [
        223,
        101,
        185,
        185,
        174,
        103,
        208,
        126
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "parentOath"
        },
        {
          "name": "childOath",
          "writable": true
        },
        {
          "name": "delegationLink",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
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
          "name": "agent",
          "writable": true,
          "relations": [
            "childOath"
          ]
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
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "closeOath",
      "docs": [
        "User-initiated rent reclamation on terminal oaths with empty vaults."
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
        "Create a new oath. Both the user and the agent must sign."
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
            "CHECK: the config PDA, always passed so pause and minimum stake cannot",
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
          "optional": true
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
        "Delegate a strictly narrower recursive sub-oath from an authorized agent to a sub-agent."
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
            "The parent oath's agent, acting as the authorizing delegator of the child oath."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "subAgent",
          "docs": [
            "The sub-agent receiving the narrowed sub-oath and posting its own stake."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "parentOath",
          "writable": true
        },
        {
          "name": "parentDelegation",
          "docs": [
            "CHECK: the parent's delegation link PDA, always passed so the depth",
            "limit cannot be skipped. It is uninitialized when the parent is a root",
            "oath; read with `load_if_initialized`."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "parentOath"
              }
            ]
          }
        },
        {
          "name": "config",
          "docs": [
            "CHECK: the config PDA, read with `load_if_initialized`."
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
          "name": "delegationLink",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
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
      "name": "expireOath",
      "docs": [
        "Permissionless expiry settlement after expiry timestamp."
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
          "name": "config",
          "optional": true,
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
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "extendOath",
      "docs": [
        "User-signed extension of expiry, spend caps, or whitelisted recipients."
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
        "User-initiated happy-path close. Stake returns to agent."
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
          "writable": true,
          "optional": true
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
        "Initialize singleton protocol configuration (authority, oracle, keeper fee)."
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
      "name": "recordAction",
      "docs": [
        "Pre-commit an intended agent action. Reverts on scope or cap violation."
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
      "name": "recordActionWithDomain",
      "docs": [
        "Pre-commit an intended agent action with on-chain SHA-256 Merkle domain verification."
      ],
      "discriminator": [
        105,
        199,
        183,
        81,
        91,
        74,
        110,
        226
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
              "name": "recordActionWithDomainArgs"
            }
          }
        }
      ]
    },
    {
      "name": "recordActionWithReceipt",
      "docs": [
        "Pre-commit an intended agent action and mint an immutable on-chain ActionReceipt PDA."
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
        "Register or update an on-chain AgentProfile identity and reputation PDA."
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
        "User-initiated revocation. Status -> Revoked and stake returns to agent."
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
          "writable": true,
          "optional": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "slash",
      "docs": [
        "Permissionless slash with oracle Ed25519 attestation. Moves full vault to user."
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
          "docs": [
            "CHECK: the config PDA, always passed so a rotated oracle cannot be",
            "bypassed; read with `load_if_initialized`."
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
          "optional": true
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
        "Update singleton protocol configuration (authority-only)."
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
      "name": "delegationLink",
      "discriminator": [
        51,
        25,
        139,
        198,
        194,
        4,
        196,
        209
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
      "name": "actionRejected",
      "discriminator": [
        3,
        35,
        59,
        10,
        118,
        29,
        59,
        83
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
      "name": "delegationCascadeRevoked",
      "discriminator": [
        81,
        209,
        183,
        37,
        250,
        248,
        145,
        32
      ]
    },
    {
      "name": "domainActionRecorded",
      "discriminator": [
        205,
        11,
        168,
        161,
        240,
        103,
        4,
        14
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
      "msg": "Recipient is not in this oath's whitelist."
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
      "name": "domainSetMismatch",
      "msg": "Domain set does not match the hash committed at creation."
    },
    {
      "code": 6019,
      "name": "domainNotAllowed",
      "msg": "Domain is not in this oath's committed set."
    },
    {
      "code": 6020,
      "name": "unauthorizedSigner",
      "msg": "Signer is not authorized for this account."
    },
    {
      "code": 6021,
      "name": "protocolPaused",
      "msg": "Protocol is currently paused."
    },
    {
      "code": 6022,
      "name": "stakeBelowMinimum",
      "msg": "Stake amount is below the protocol minimum."
    },
    {
      "code": 6023,
      "name": "invalidDomainProof",
      "msg": "Domain Merkle proof does not match allowed_domains_hash."
    },
    {
      "code": 6024,
      "name": "domainTooLong",
      "msg": "Domain exceeds maximum length."
    },
    {
      "code": 6025,
      "name": "merkleProofTooDeep",
      "msg": "Merkle proof exceeds maximum depth."
    },
    {
      "code": 6026,
      "name": "invalidExtension",
      "msg": "Extension parameters must strictly expand expiry or caps."
    },
    {
      "code": 6027,
      "name": "delegationScopeExceeded",
      "msg": "Delegated sub-oath exceeds parent oath scope, budget, or expiry."
    },
    {
      "code": 6028,
      "name": "delegationDepthExceeded",
      "msg": "Delegation depth exceeds protocol maximum."
    },
    {
      "code": 6029,
      "name": "oathNotTerminal",
      "msg": "Oath must be in a terminal state before closing."
    },
    {
      "code": 6030,
      "name": "vaultNotEmpty",
      "msg": "Stake vault must be empty before closing oath."
    },
    {
      "code": 6031,
      "name": "agentNameTooLong",
      "msg": "Agent name exceeds maximum length."
    },
    {
      "code": 6032,
      "name": "metadataUriTooLong",
      "msg": "Metadata URI exceeds maximum length."
    },
    {
      "code": 6033,
      "name": "keeperFeeTooHigh",
      "msg": "Keeper fee exceeds protocol maximum."
    },
    {
      "code": 6034,
      "name": "parentOathStillActive",
      "msg": "Parent oath is still active and unexpired; cascade revocation not permitted."
    },
    {
      "code": 6035,
      "name": "invalidDelegationLink",
      "msg": "Delegation link does not match the provided parent and child oaths."
    },
    {
      "code": 6036,
      "name": "invalidReceiptSequence",
      "msg": "Receipt sequence number does not match oath.action_count + 1."
    },
    {
      "code": 6037,
      "name": "invalidAgentProfile",
      "msg": "Provided AgentProfile PDA does not match the oath's agent."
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
          }
        ]
      }
    },
    {
      "name": "actionRejected",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "oath",
            "type": "pubkey"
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
            "name": "reason",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "actionType",
      "docs": [
        "Categories of action an agent can take."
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
          }
        ]
      }
    },
    {
      "name": "agentProfile",
      "docs": [
        "On-chain identity and O(1) reputation ledger for an AI agent.",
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
      "name": "delegationCascadeRevoked",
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
            "name": "caller",
            "type": "pubkey"
          },
          {
            "name": "returnedToSubAgent",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "delegationLink",
      "docs": [
        "Cryptographic link between a parent oath and a delegated sub-oath.",
        "",
        "PDA seeds: [\"delegation\", child_oath_pubkey].",
        "Guarantees strict scope narrowing across multi-agent delegation chains."
      ],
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
            "name": "createdAt",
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
      "name": "domainActionRecorded",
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
        "Layout is frozen for backward compatibility with deployed devnet accounts."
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
            "name": "transferredToUser",
            "type": "u64"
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
      "name": "protocolConfig",
      "docs": [
        "Singleton protocol configuration PDA.",
        "",
        "PDA seeds: [\"config\"].",
        "Allows governance to rotate the slash oracle, tune keeper fees,",
        "enforce a minimum stake, or pause new oath creation."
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
              "Bare domain for this action, for example `api.example.com`.",
              "Empty when the oath committed a zero domain hash."
            ],
            "type": "string"
          },
          {
            "name": "domainSet",
            "docs": [
              "Exact preimage of `allowed_domains_hash`: the sorted domains joined by `,`."
            ],
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "recordActionWithDomainArgs",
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
        "A slash is authorized by an Ed25519 signature from the oracle",
        "over the bytes `oath_pda || violation_tx_sig`. The caller bundles",
        "an Ed25519 precompile instruction as ix[0] of the transaction; our",
        "handler introspects it via the instructions sysvar."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "violationTxSig",
            "type": {
              "array": [
                "u8",
                64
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
