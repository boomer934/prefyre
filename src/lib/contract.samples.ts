// Generato da src-tauri/crates/core/tests/contract.rs: non modificare a mano.
import type {
  Activity,
  AppError,
  AppSettings,
  BenchResult,
  BuildInfo,
  DiscoveredModel,
  EngineKind,
  EngineRecords,
  Events,
  ExpertMap,
  ExternalEngine,
  HarnessId,
  HarnessInfo,
  HarnessSetupPreview,
  InferenceSample,
  Issue,
  IssueCode,
  ModelEntry,
  ModelManifest,
  ModelSettings,
  RequestRecord,
  RunState,
  SlotSample,
  TerminalSession,
} from './contract';

export const s1 = {
  "basalt": true,
  "llamacpp": true,
  "fermion": true,
  "strata": true,
  "ollama": true,
  "custom": true,
} satisfies Record<EngineKind, true>;

export const s2 = {
  "model-file-missing": true,
  "model-part-missing": true,
  "engine-missing": true,
  "config-invalid": true,
  "port-conflict": true,
  "memory-risk": true,
  "never-tested": true,
  "last-start-failed": true,
} satisfies Record<IssueCode, true>;

export const s3 = {
  "blocking": true,
  "warning": true,
} satisfies Record<Issue['severity'], true>;

export const s4 = {
  "idle": true,
  "prefill": true,
  "decode": true,
} satisfies Record<Activity, true>;

export const s5 = {
  "idle": true,
  "prefill": true,
  "decode": true,
  "preempted": true,
} satisfies Record<SlotSample['state'], true>;

export const s6 = {
  "running": true,
  "done": true,
  "error": true,
  "cancelled": true,
} satisfies Record<RequestRecord['status'], true>;

export const s7 = {
  "claude-code": true,
  "opencode": true,
  "deepseek-harness": true,
  "antigravity": true,
  "hermes": true,
} satisfies Record<HarnessId, true>;

export const s8 = {
  "embedded": true,
  "window": true,
} satisfies Record<HarnessInfo['mode'], true>;

export const s9 = {
  "supported": true,
  "unsupported": true,
  "unknown": true,
} satisfies Record<HarnessInfo['localModels'], true>;

export const s10 = {
  "session": true,
  "config": true,
  "none": true,
} satisfies Record<HarnessInfo['link'], true>;

export const s11 = {
  "full": true,
  "reduced": true,
  "system": true,
} satisfies Record<AppSettings['motion'], true>;

export const s12 = {
  "manifest": {
    "schemaVersion": 1,
    "id": "m",
    "name": "M",
    "description": "d",
    "engine": "llamacpp",
    "modelFiles": [
      "a.gguf"
    ],
    "engineConfigPath": "c",
    "launch": {
      "exe": "e",
      "args": [
        "-m"
      ],
      "cwd": "c",
      "env": {
        "A": "b"
      }
    },
    "endpoint": {
      "host": "127.0.0.1",
      "port": 8080,
      "healthPath": "/health",
      "servedModel": "m",
      "openai": true,
      "anthropic": false
    },
    "settings": {
      "contextTokens": 1,
      "kvType": "q8_0",
      "temperature": 0.5,
      "topP": 0.9,
      "topK": 40,
      "minP": 0.1,
      "reasoningEffort": "low",
      "maxOutputTokens": 1,
      "port": 8080
    },
    "capabilities": {
      "tools": false,
      "vision": false,
      "reasoning": false
    },
    "quantization": "Q4",
    "tags": [
      "t"
    ]
  },
  "issues": [
    {
      "code": "memory-risk",
      "severity": "warning",
      "message": "m",
      "fix": null
    },
    {
      "code": "engine-missing",
      "severity": "blocking",
      "message": "m",
      "fix": "f"
    }
  ],
  "startable": true,
  "favorite": false,
  "editableSettings": [
    "contextTokens",
    "kvType",
    "maxOutputTokens",
    "minP",
    "port",
    "reasoningEffort",
    "temperature",
    "topK",
    "topP"
  ],
  "sizeBytes": 1,
  "lastUsedAt": "t",
  "lastTestedAt": "t",
  "bestDecodeTps": 1.0
} satisfies ModelEntry;

export const s13 = {
  "contextTokens": true,
  "kvType": true,
  "maxOutputTokens": true,
  "minP": true,
  "port": true,
  "reasoningEffort": true,
  "temperature": true,
  "topK": true,
  "topP": true,
} satisfies Record<keyof ModelSettings, true>;

export const s14 = {
  "capabilities": {
    "reasoning": false,
    "tools": false,
    "vision": false
  },
  "description": "d",
  "endpoint": {
    "anthropic": false,
    "healthPath": "/health",
    "host": "127.0.0.1",
    "openai": true,
    "port": 8080,
    "servedModel": "m"
  },
  "engine": "llamacpp",
  "engineConfigPath": "c",
  "id": "m",
  "launch": {
    "args": [
      "-m"
    ],
    "cwd": "c",
    "env": {
      "A": "b"
    },
    "exe": "e"
  },
  "modelFiles": [
    "a.gguf"
  ],
  "name": "M",
  "quantization": "Q4",
  "schemaVersion": 1,
  "settings": {
    "contextTokens": 1,
    "kvType": "q8_0",
    "maxOutputTokens": 1,
    "minP": 0.1,
    "port": 8080,
    "reasoningEffort": "low",
    "temperature": 0.5,
    "topK": 40,
    "topP": 0.9
  },
  "tags": [
    "t"
  ]
} satisfies ModelManifest;

export const s15 = {
  "code": "engine-missing",
  "severity": "blocking",
  "message": "m",
  "fix": "f"
} satisfies Issue;

export const s16 = {
  "path": "p",
  "engineGuess": "llamacpp",
  "sizeBytes": 1,
  "suggestedManifest": {
    "schemaVersion": 1,
    "id": "m",
    "name": "M",
    "description": "d",
    "engine": "llamacpp",
    "modelFiles": [
      "a.gguf"
    ],
    "engineConfigPath": "c",
    "launch": {
      "exe": "e",
      "args": [
        "-m"
      ],
      "cwd": "c",
      "env": {
        "A": "b"
      }
    },
    "endpoint": {
      "host": "127.0.0.1",
      "port": 8080,
      "healthPath": "/health",
      "servedModel": "m",
      "openai": true,
      "anthropic": false
    },
    "settings": {
      "contextTokens": 1,
      "kvType": "q8_0",
      "temperature": 0.5,
      "topP": 0.9,
      "topK": 40,
      "minP": 0.1,
      "reasoningEffort": "low",
      "maxOutputTokens": 1,
      "port": 8080
    },
    "capabilities": {
      "tools": false,
      "vision": false,
      "reasoning": false
    },
    "quantization": "Q4",
    "tags": [
      "t"
    ]
  },
  "unavailableReason": "r"
} satisfies DiscoveredModel;

export const s17 = {
  "pid": 1,
  "engine": "ollama",
  "port": 1,
  "servedModel": "m",
  "matchedModelId": "m"
} satisfies Omit<ExternalEngine, 'engine'> & { engine: string };

export const s18 = {
  "at": "t",
  "gpu": {
    "name": "g",
    "driver": "d",
    "cuda": "13",
    "tempC": 1.0,
    "utilPct": 1.0,
    "powerW": 1.0,
    "powerLimitW": 1.0,
    "vramUsedBytes": 1,
    "vramTotalBytes": 1,
    "coreMhz": 1,
    "memMhz": 1,
    "fanPct": 1,
    "throttle": "x",
    "pcieRxBytesPerSec": 1.0,
    "pcieTxBytesPerSec": 1.0,
    "vramParts": {
      "experts": 1,
      "kv": 1,
      "other": 1
    }
  },
  "system": {
    "cpuPct": 1.0,
    "ramUsedBytes": 1,
    "ramTotalBytes": 2,
    "diskReadBytesPerSec": 1.0
  },
  "inference": {
    "activity": "decode",
    "decodeTps": 1.0,
    "prefillTps": 1.0,
    "prefillProgress": 1.0,
    "ttftMs": 1.0,
    "contextUsed": 1,
    "contextTotal": 1,
    "requestsRunning": 1,
    "requestsWaiting": 1,
    "draftAcceptance": 1.0,
    "derived": [
      "ttftMs"
    ]
  },
  "experts": {
    "vramBytes": 1,
    "ramBytes": 1,
    "diskBytes": 1,
    "hitRate": 1.0,
    "total": 1,
    "onDisk": 1,
    "cpuHitRate": 1.0,
    "peerHitRate": 1.0,
    "pcieShare": 1.0,
    "ssdShare": 1.0,
    "lookupsPerSec": 1.0
  },
  "slots": [
    {
      "id": 0,
      "state": "idle",
      "promptTokens": 1,
      "prefillDone": 1,
      "cachedTokens": 1,
      "generated": 1,
      "maxTokens": 1,
      "tps": 1.0,
      "contextUsed": 1,
      "contextTotal": 1,
      "draftLength": 1.0,
      "vramHitRate": 1.0
    }
  ],
  "conversationCache": {
    "parked": 1,
    "bytes": 1,
    "budgetBytes": 1,
    "evictions": 1,
    "restores": 1,
    "restoredTokens": 1,
    "diskConversations": 1,
    "diskBytes": 1,
    "diskBudgetBytes": 1
  }
} satisfies Events['telemetry://tick'];

export const s19 = {
  "activity": "decode",
  "decodeTps": 1.0,
  "prefillTps": 1.0,
  "prefillProgress": 1.0,
  "ttftMs": 1.0,
  "contextUsed": 1,
  "contextTotal": 1,
  "requestsRunning": 1,
  "requestsWaiting": 1,
  "draftAcceptance": 1.0,
  "derived": [
    "ttftMs"
  ]
} satisfies Omit<InferenceSample, 'activity'> & { activity: string | null };

export const s20 = {
  "id": 0,
  "state": "idle",
  "promptTokens": 1,
  "prefillDone": 1,
  "cachedTokens": 1,
  "generated": 1,
  "maxTokens": 1,
  "tps": 1.0,
  "contextUsed": 1,
  "contextTotal": 1,
  "draftLength": 1.0,
  "vramHitRate": 1.0
} satisfies Omit<SlotSample, 'state'> & { state: string };

export const s21 = {
  "engine": "basalt",
  "version": "1",
  "commit": "c",
  "exePath": "e",
  "configPath": "c",
  "effectiveArgs": [
    "a"
  ],
  "details": [
    [
      "k",
      "v"
    ]
  ]
} satisfies Omit<BuildInfo, 'engine' | 'details'> & { engine: string; details: string[][] };

export const s22 = {
  "id": "r",
  "at": "t",
  "promptTokens": 1,
  "outputTokens": 1,
  "prefillTps": 1.0,
  "decodeTps": 1.0,
  "ttftMs": 1.0,
  "durationMs": 1.0,
  "status": "done",
  "cachedTokens": 1,
  "draftAcceptance": 1.0,
  "finishReason": "stop",
  "hitRate": 1.0,
  "path": "/v1",
  "derived": [
    "durationMs"
  ]
} satisfies Omit<RequestRecord, 'status'> & { status: string };

export const s23 = {
  "id": "b",
  "modelId": "m",
  "at": "t",
  "engineVersion": "1",
  "promptTokens": 1,
  "outputTokens": 1,
  "prefillTps": 1.0,
  "decodeTps": 1.0,
  "ttftMs": 1.0,
  "peakTempC": 1.0,
  "peakVramBytes": 1,
  "derived": [
    "ttftMs"
  ],
  "promptVersion": 2
} satisfies BenchResult;

export const s24 = {
  "decode": {
    "tps": 1.0,
    "tokens": 1,
    "at": "t"
  },
  "prefill": null,
  "totals": {
    "since": "t",
    "requests": 1,
    "promptTokens": 1,
    "reusedTokens": 1,
    "outputTokens": 1,
    "promptMs": 1.0,
    "decodeMs": 1.0
  }
} satisfies EngineRecords;

export const s25 = {
  "since": "t",
  "requests": 1,
  "promptTokens": 1,
  "reusedTokens": 1,
  "outputTokens": 1,
  "promptMs": 1.0,
  "decodeMs": 1.0
} satisfies EngineRecords['totals'];

export const s26 = {
  "id": "claude-code",
  "name": "n",
  "installed": true,
  "version": "1",
  "exePath": "e",
  "mode": "embedded",
  "localModels": "supported",
  "link": "session",
  "configuredForModelId": "m",
  "note": "n"
} satisfies Omit<HarnessInfo, 'id' | 'mode' | 'localModels' | 'link'> & Record<'id' | 'mode' | 'localModels' | 'link', string>;

export const s27 = {
  "id": "t",
  "harnessId": "hermes",
  "modelId": "m",
  "cwd": "c",
  "startedAt": "t",
  "alive": true
} satisfies Omit<TerminalSession, 'harnessId'> & { harnessId: string };

export const s28 = {
  "id": "t",
  "exitCode": 0
} satisfies Events['terminal://exit'];

export const s29 = {
  "chatId": "c",
  "text": "x",
  "reasoning": false,
  "done": true,
  "error": "e"
} satisfies Events['chat://delta'];

export const s30 = {
  "closeToTray": false,
  "startWithWindows": false,
  "motion": "system",
  "tempAlertC": 83.0,
  "recentFolders": [],
  "modelFolders": [],
  "theme": {
    "preset": "banco-di-prova",
    "custom": {
      "from": "#000000",
      "to": "#ffffff",
      "angleDeg": 90.0
    }
  }
} satisfies Omit<AppSettings, 'motion'> & { motion: string };

export const s31 = {
  "code": "io",
  "message": "m",
  "detail": "d"
} satisfies AppError;

export const s32 = {
  "manifest": {
    "schemaVersion": 1,
    "id": "m",
    "name": "M",
    "description": null,
    "engine": "llamacpp",
    "modelFiles": [
      "a.gguf"
    ],
    "engineConfigPath": null,
    "launch": {
      "exe": "e",
      "args": [
        "-m"
      ],
      "cwd": null,
      "env": {
        "A": "b"
      }
    },
    "endpoint": {
      "host": "127.0.0.1",
      "port": 8080,
      "healthPath": "/health",
      "servedModel": "m",
      "openai": true,
      "anthropic": false
    },
    "settings": {
      "contextTokens": null,
      "kvType": null,
      "temperature": null,
      "topP": null,
      "topK": null,
      "minP": null,
      "reasoningEffort": null,
      "maxOutputTokens": null,
      "port": null
    },
    "capabilities": {
      "tools": false,
      "vision": false,
      "reasoning": false
    },
    "quantization": null,
    "tags": [
      "t"
    ]
  },
  "issues": [
    {
      "code": "memory-risk",
      "severity": "warning",
      "message": "m",
      "fix": null
    },
    {
      "code": "engine-missing",
      "severity": "blocking",
      "message": "m",
      "fix": "f"
    }
  ],
  "startable": true,
  "favorite": false,
  "editableSettings": [
    "contextTokens",
    "kvType",
    "maxOutputTokens",
    "minP",
    "port",
    "reasoningEffort",
    "temperature",
    "topK",
    "topP"
  ],
  "sizeBytes": null,
  "lastUsedAt": null,
  "lastTestedAt": null,
  "bestDecodeTps": null
} satisfies ModelEntry;

export const s33 = {
  "contextTokens": true,
  "kvType": true,
  "maxOutputTokens": true,
  "minP": true,
  "port": true,
  "reasoningEffort": true,
  "temperature": true,
  "topK": true,
  "topP": true,
} satisfies Record<keyof ModelSettings, true>;

export const s34 = {
  "capabilities": {
    "reasoning": false,
    "tools": false,
    "vision": false
  },
  "description": null,
  "endpoint": {
    "anthropic": false,
    "healthPath": "/health",
    "host": "127.0.0.1",
    "openai": true,
    "port": 8080,
    "servedModel": "m"
  },
  "engine": "llamacpp",
  "engineConfigPath": null,
  "id": "m",
  "launch": {
    "args": [
      "-m"
    ],
    "cwd": null,
    "env": {
      "A": "b"
    },
    "exe": "e"
  },
  "modelFiles": [
    "a.gguf"
  ],
  "name": "M",
  "quantization": null,
  "schemaVersion": 1,
  "settings": {
    "contextTokens": null,
    "kvType": null,
    "maxOutputTokens": null,
    "minP": null,
    "port": null,
    "reasoningEffort": null,
    "temperature": null,
    "topK": null,
    "topP": null
  },
  "tags": [
    "t"
  ]
} satisfies ModelManifest;

export const s35 = {
  "code": "engine-missing",
  "severity": "blocking",
  "message": "m",
  "fix": null
} satisfies Issue;

export const s36 = {
  "path": "p",
  "engineGuess": "llamacpp",
  "sizeBytes": 1,
  "suggestedManifest": null,
  "unavailableReason": null
} satisfies DiscoveredModel;

export const s37 = {
  "pid": 1,
  "engine": "ollama",
  "port": 1,
  "servedModel": null,
  "matchedModelId": null
} satisfies Omit<ExternalEngine, 'engine'> & { engine: string };

export const s38 = {
  "at": "t",
  "gpu": {
    "name": "g",
    "driver": "d",
    "cuda": null,
    "tempC": null,
    "utilPct": null,
    "powerW": null,
    "powerLimitW": null,
    "vramUsedBytes": null,
    "vramTotalBytes": null,
    "coreMhz": null,
    "memMhz": null,
    "fanPct": null,
    "throttle": null,
    "pcieRxBytesPerSec": null,
    "pcieTxBytesPerSec": null,
    "vramParts": null
  },
  "system": {
    "cpuPct": 1.0,
    "ramUsedBytes": 1,
    "ramTotalBytes": 2,
    "diskReadBytesPerSec": null
  },
  "inference": {
    "activity": null,
    "decodeTps": null,
    "prefillTps": null,
    "prefillProgress": null,
    "ttftMs": null,
    "contextUsed": null,
    "contextTotal": null,
    "requestsRunning": null,
    "requestsWaiting": null,
    "draftAcceptance": null,
    "derived": [
      "ttftMs"
    ]
  },
  "experts": {
    "vramBytes": null,
    "ramBytes": null,
    "diskBytes": null,
    "hitRate": null,
    "total": null,
    "onDisk": null,
    "cpuHitRate": null,
    "peerHitRate": null,
    "pcieShare": null,
    "ssdShare": null,
    "lookupsPerSec": null
  },
  "slots": [
    {
      "id": 0,
      "state": "idle",
      "promptTokens": null,
      "prefillDone": null,
      "cachedTokens": null,
      "generated": null,
      "maxTokens": null,
      "tps": null,
      "contextUsed": null,
      "contextTotal": null,
      "draftLength": null,
      "vramHitRate": null
    }
  ],
  "conversationCache": {
    "parked": null,
    "bytes": null,
    "budgetBytes": null,
    "evictions": null,
    "restores": null,
    "restoredTokens": null,
    "diskConversations": null,
    "diskBytes": null,
    "diskBudgetBytes": null
  }
} satisfies Events['telemetry://tick'];

export const s39 = {
  "activity": null,
  "decodeTps": null,
  "prefillTps": null,
  "prefillProgress": null,
  "ttftMs": null,
  "contextUsed": null,
  "contextTotal": null,
  "requestsRunning": null,
  "requestsWaiting": null,
  "draftAcceptance": null,
  "derived": [
    "ttftMs"
  ]
} satisfies Omit<InferenceSample, 'activity'> & { activity: string | null };

export const s40 = {
  "id": 0,
  "state": "idle",
  "promptTokens": null,
  "prefillDone": null,
  "cachedTokens": null,
  "generated": null,
  "maxTokens": null,
  "tps": null,
  "contextUsed": null,
  "contextTotal": null,
  "draftLength": null,
  "vramHitRate": null
} satisfies Omit<SlotSample, 'state'> & { state: string };

export const s41 = {
  "engine": "basalt",
  "version": null,
  "commit": null,
  "exePath": "e",
  "configPath": null,
  "effectiveArgs": [
    "a"
  ],
  "details": [
    [
      "k",
      "v"
    ]
  ]
} satisfies Omit<BuildInfo, 'engine' | 'details'> & { engine: string; details: string[][] };

export const s42 = {
  "id": "r",
  "at": "t",
  "promptTokens": null,
  "outputTokens": null,
  "prefillTps": null,
  "decodeTps": null,
  "ttftMs": null,
  "durationMs": null,
  "status": "done",
  "cachedTokens": null,
  "draftAcceptance": null,
  "finishReason": null,
  "hitRate": null,
  "path": null,
  "derived": [
    "durationMs"
  ]
} satisfies Omit<RequestRecord, 'status'> & { status: string };

export const s43 = {
  "id": "b",
  "modelId": "m",
  "at": "t",
  "engineVersion": null,
  "promptTokens": 1,
  "outputTokens": 1,
  "prefillTps": null,
  "decodeTps": null,
  "ttftMs": null,
  "peakTempC": null,
  "peakVramBytes": null,
  "derived": [
    "ttftMs"
  ],
  "promptVersion": null
} satisfies BenchResult;

export const s44 = {
  "decode": null,
  "prefill": null,
  "totals": null
} satisfies EngineRecords;

export const s45 = {
  "since": null,
  "requests": 1,
  "promptTokens": 1,
  "reusedTokens": null,
  "outputTokens": 1,
  "promptMs": null,
  "decodeMs": null
} satisfies EngineRecords['totals'];

export const s46 = {
  "id": "claude-code",
  "name": "n",
  "installed": true,
  "version": null,
  "exePath": null,
  "mode": "embedded",
  "localModels": "supported",
  "link": "session",
  "configuredForModelId": null,
  "note": null
} satisfies Omit<HarnessInfo, 'id' | 'mode' | 'localModels' | 'link'> & Record<'id' | 'mode' | 'localModels' | 'link', string>;

export const s47 = {
  "id": "t",
  "harnessId": "hermes",
  "modelId": null,
  "cwd": "c",
  "startedAt": "t",
  "alive": true
} satisfies Omit<TerminalSession, 'harnessId'> & { harnessId: string };

export const s48 = {
  "id": "t",
  "exitCode": null
} satisfies Events['terminal://exit'];

export const s49 = {
  "chatId": "c",
  "text": "x",
  "reasoning": false,
  "done": true,
  "error": null
} satisfies Events['chat://delta'];

export const s50 = {
  "closeToTray": false,
  "startWithWindows": false,
  "motion": "system",
  "tempAlertC": 83.0,
  "recentFolders": [],
  "modelFolders": [],
  "theme": {
    "preset": "banco-di-prova",
    "custom": null
  }
} satisfies Omit<AppSettings, 'motion'> & { motion: string };

export const s51 = {
  "code": "io",
  "message": "m",
  "detail": null
} satisfies AppError;

export const s52 = {
  "id": "t",
  "dataBase64": "eA=="
} satisfies Events['terminal://data'];

export const s53 = {
  "modelId": "m",
  "phase": "p",
  "progress": 0.5
} satisfies Events['bench://progress'];

export const s54 = {
  "total": 1,
  "tier": [
    0
  ],
  "routed": [
    1.0
  ]
} satisfies ExpertMap;

export const s55 = {
  "harnessId": "opencode",
  "modelId": "m",
  "files": [
    {
      "path": "p",
      "diff": "d"
    }
  ],
  "token": "t"
} satisfies Omit<HarnessSetupPreview, 'harnessId'> & { harnessId: string };

export const s56 = {
  "state": "idle"
} satisfies Omit<Extract<RunState, { state: 'idle' }>, 'state'> & { state: string };

export const s57 = {
  "modelId": "m",
  "phase": "p",
  "progress": null,
  "startedAt": "t",
  "state": "starting"
} satisfies Omit<Extract<RunState, { state: 'starting' }>, 'state'> & { state: string };

export const s58 = {
  "modelId": "m",
  "phase": "p",
  "progress": 0.5,
  "startedAt": "t",
  "state": "starting"
} satisfies Omit<Extract<RunState, { state: 'starting' }>, 'state'> & { state: string };

export const s59 = {
  "modelId": null,
  "owned": false,
  "pid": 1,
  "port": 1,
  "readyAt": null,
  "startedAt": "t",
  "state": "ready"
} satisfies Omit<Extract<RunState, { state: 'ready' }>, 'state'> & { state: string };

export const s60 = {
  "modelId": "m",
  "owned": true,
  "pid": 1,
  "port": 1,
  "readyAt": "t",
  "startedAt": "t",
  "state": "ready"
} satisfies Omit<Extract<RunState, { state: 'ready' }>, 'state'> & { state: string };

export const s61 = {
  "modelId": "m",
  "state": "stopping"
} satisfies Omit<Extract<RunState, { state: 'stopping' }>, 'state'> & { state: string };

export const s62 = {
  "exitCode": null,
  "logTail": [
    "l"
  ],
  "message": "x",
  "modelId": "m",
  "state": "failed"
} satisfies Omit<Extract<RunState, { state: 'failed' }>, 'state'> & { state: string };

export const s63 = {
  "exitCode": 1,
  "logTail": [],
  "message": "x",
  "modelId": "m",
  "state": "failed"
} satisfies Omit<Extract<RunState, { state: 'failed' }>, 'state'> & { state: string };

export const s64 = {
  "idle": true,
  "starting": true,
  "ready": true,
  "stopping": true,
  "failed": true,
} satisfies Record<RunState['state'], true>;
