/**
 * Persistent state store, coexistence settings, strict knowledge-boundary filtering,
 * Rumor Mill, Voice DNA, Scene HUD, Smart Reply Cleaner, and ST Lorebook export.
 */

export const MODULE_NAME = 'ai_studio_living_world';
export const EXTENSION_PROMPT_KEY = 'ai_studio_living_world_injection';

export const WEB_AI_TARGETS = [
    { id: 'aistudio', label: 'Google AI Studio', url: 'https://aistudio.google.com/prompts/new_chat' },
    { id: 'gemini', label: 'Gemini Web', url: 'https://gemini.google.com/app' },
    { id: 'claude', label: 'Claude', url: 'https://claude.ai/new' },
    { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
    { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/' },
    { id: 'grok', label: 'Grok', url: 'https://grok.com/' },
    { id: 'perplexity', label: 'Perplexity', url: 'https://www.perplexity.ai/' },
    { id: 'qwen', label: 'Qwen Chat', url: 'https://chat.qwen.ai/' },
    { id: 'mistral', label: 'Mistral Le Chat', url: 'https://chat.mistral.ai/chat' },
    { id: 'custom', label: 'Custom URL', url: '' },
];

export const CANON_FANON_MODES = [
    {
        id: 'strict_canon',
        label: 'Strict Canon',
        rule: 'Follow official canon strictly; avoid unconfirmed fanon interpretations.',
    },
    {
        id: 'balanced',
        label: 'Balanced (Canon + Good Fanon)',
        rule: 'Anchor in official canon while welcoming beloved, plausible fanon that enriches the character; avoid flat flanderization.',
    },
    {
        id: 'fanon_rich',
        label: 'Fanon-Rich',
        rule: 'Freely blend official canon with popular community fanon, headcanons, and running jokes while keeping core depth (no one-note flanderization).',
    },
];

export const DIRECTOR_PACING_CHIPS = [
    { id: 'slow_burn', label: 'Slow Burn & Subtext', text: 'Prioritize subtle body language, unspoken tension, and unhurried pacing over rushing conclusions.' },
    { id: 'raise_tension', label: 'Raise Tension', text: 'Escalate stakes or introduce a grounded complication without breaking realism.' },
    { id: 'canon_strict', label: 'Strict Canon Voice', text: 'Hold tightly to canon speech cadence, mannerisms, and worldview; avoid generic AI phrasing or fanon cliches.' },
    { id: 'inner_thought', label: 'Deep Inner Thought', text: 'Weave in brief, authentic internal reasoning showing what the character notices and privately suspects.' },
    { id: 'living_world', label: 'No Protagonist-Bias', text: 'NPCs, bystanders, and institutions act on independent agendas rather than orbiting the protagonist.' },
    { id: 'banter', label: 'Natural Banter', text: 'Keep dialogue snappy, realistic, and distinct per speaker; allow interruptions and friction.' },
    { id: 'sensory', label: 'Environmental Detail', text: 'Ground the scene in lighting, sound, weather, and physical space.' },
    { id: 'twist', label: 'Grounded Complication', text: 'Introduce an unexpected but logically foreshadowed obstacle, arrival, or revelation.' },
];

export const DEFAULT_SETTINGS = {
    enabled: true,
    // Non-intrusive UI modes: 'full' | 'mini' | 'drawer_only'
    quickBarMode: 'mini',
    showSceneHudBar: false,
    // Zero-conflict coexistence toggles (disable any section handled by another ST extension!)
    autoInjectToST: true,
    injectSummary: true,
    injectDossier: true,
    injectVoiceDna: true,
    injectBoundaries: true,
    injectEvents: true,
    injectRumors: true,
    injectHud: true,
    injectLore: true,
    // Reply injection interoperability
    emitMessageReceivedOnInject: true,
    smartCleanReply: true,
    requestHudFooter: false,
    // Prompt Copier & Multi-AI Web Target settings
    autoCopyOnGenerate: false,
    autoOpenAIStudio: true,
    aiStudioUrl: 'https://aistudio.google.com/prompts/new_chat',
    targetRp: 'aistudio',
    targetMedia: 'aistudio',
    targetResearch: 'aistudio',
    targetUtility: 'aistudio',
    customWebAiUrl: '',
    maxRecentMessages: 24,
    summarizeThreshold: 8,
    injectionDepth: 1,
    // Director steering (ephemeral per-turn options persisted cleanly)
    activePacingChips: ['canon_strict', 'living_world'],
    directorOocNote: '',
    // Optional free-tier API (completely separate from SillyTavern's own Custom Model!)
    optionalApiProvider: 'none', // 'none' | 'gemini' | 'groq' | 'openai_compat'
    optionalApiBaseUrl: '',
    optionalApiKey: '',
    optionalApiModel: '',
    // Delta tracking for long Google AI Studio threads
    sessionMeta: {
        lastCopiedChatLength: 0,
        lastCopiedAt: 0,
    },
    // Persistent Living World state
    world: {
        name: 'My Living World',
        genre: 'Roleplay',
        inWorldTime: 'Day 1, Morning',
        settingSummary: '',
        rollingSummary: '',
        lastSummarizedCount: 0,
        hud: {
            location: 'Unspecified',
            weather: 'Clear',
            tension: 3,
            activeThreads: [], // [string]
            characterMood: '',
            characterCondition: '',
        },
        factions: [], // [{ id, name, goals, status }]
        events: [], // [{ id, time, title, description, consequences, visibility, witnesses, knownBy, source }]
        rumors: [], // [{ id, time, title, claim, truthLevel: 'verified_fact'|'distorted_rumor'|'disinformation', spreadBy, knownBy }]
        interludes: [], // [{ id, time, title, participants, sceneText, secretFromProtagonist }]
        loreEntries: [], // [{ id, title, keywords, content, canonStatus, confidence, sources }]
    },
    // Per-character profiles keyed by avatar filename or character name
    characters: {},
};

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

export function getSTContext() {
    if (typeof SillyTavern !== 'undefined' && typeof SillyTavern.getContext === 'function') {
        return SillyTavern.getContext();
    }
    return null;
}

export function getSettings() {
    const ctx = getSTContext();
    if (!ctx) return deepClone(DEFAULT_SETTINGS);
    if (!ctx.extensionSettings[MODULE_NAME]) {
        ctx.extensionSettings[MODULE_NAME] = deepClone(DEFAULT_SETTINGS);
    }
    const s = ctx.extensionSettings[MODULE_NAME];
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) {
            s[k] = typeof v === 'object' && v !== null ? deepClone(v) : v;
        }
    }
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS.world)) {
        if (s.world[k] === undefined) {
            s.world[k] = typeof v === 'object' && v !== null ? deepClone(v) : v;
        }
    }
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS.world.hud)) {
        if (s.world.hud[k] === undefined) {
            s.world.hud[k] = typeof v === 'object' && v !== null ? deepClone(v) : v;
        }
    }
    if (!s.sessionMeta) s.sessionMeta = deepClone(DEFAULT_SETTINGS.sessionMeta);
    if (!s.characters || typeof s.characters !== 'object') s.characters = {};
    return s;
}

export function saveSettings() {
    const ctx = getSTContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
}

export function getActiveCharacterInfo() {
    const ctx = getSTContext();
    if (!ctx) return null;

    if (ctx.groupId && Array.isArray(ctx.groups)) {
        const group = ctx.groups.find((g) => String(g.id) === String(ctx.groupId));
        if (group) {
            const members = (group.members || [])
                .map((avatar) => (ctx.characters || []).find((c) => c.avatar === avatar))
                .filter(Boolean);
            return {
                isGroup: true,
                groupName: group.name || 'Group Chat',
                key: `group:${group.id}`,
                name: group.name || 'Group Chat',
                members,
                primaryChar: members[0] || null,
            };
        }
    }

    const charIdx = ctx.characterId;
    const ch =
        charIdx !== undefined && charIdx !== null && Array.isArray(ctx.characters)
            ? ctx.characters[charIdx]
            : null;
    if (!ch) return null;

    return {
        isGroup: false,
        characterId: charIdx,
        key: ch.avatar || ch.name,
        name: ch.name || ctx.name2 || 'Character',
        char: ch,
        members: [ch],
        primaryChar: ch,
    };
}

export function getCharacterKey(ch) {
    if (!ch) return 'unknown';
    return ch.avatar || ch.name || 'unknown';
}

export function getCharacterProfile(charKey, displayName = '') {
    const s = getSettings();
    if (!s.characters[charKey]) {
        s.characters[charKey] = {
            key: charKey,
            name: displayName || charKey,
            motivations: '',
            knowledgeExclusions: '',
            canonFanonMode: 'balanced',
            canonVsFanon: '',
            voiceDna: {
                cadence: '',
                verbalTics: '',
                formality: '',
                avoidPhrases: '',
                calibrationNote: '',
                lastAuditScore: null,
            },
            visualDossiers: [],
            memories: [],
            relationships: {},
        };
    } else {
        const p = s.characters[charKey];
        if (displayName && !p.name) p.name = displayName;
        if (!p.canonFanonMode) p.canonFanonMode = 'balanced';
        if (!p.voiceDna) {
            p.voiceDna = {
                cadence: '',
                verbalTics: '',
                formality: '',
                avoidPhrases: '',
                calibrationNote: '',
                lastAuditScore: null,
            };
        }
    }
    return s.characters[charKey];
}

function matchesCharacter(allowedList, charKey, charName) {
    const keyLower = String(charKey || '').toLowerCase();
    const nameLower = String(charName || '').toLowerCase();
    return (allowedList || []).some((entry) => {
        const a = String(entry || '').trim().toLowerCase();
        if (!a) return false;
        if (a === 'all' || a === 'public') return true;
        if (a === keyLower) return true;
        return Boolean(nameLower && (a === nameLower || a.includes(nameLower) || nameLower.includes(a)));
    });
}

/**
 * Strict Knowledge Boundary filter for Events.
 */
export function filterEventsForCharacter(charKey, charName = '') {
    const s = getSettings();
    const visible = [];
    const hidden = [];
    for (const ev of s.world.events || []) {
        if (ev.visibility === 'public') {
            visible.push(ev);
        } else if (matchesCharacter([...(ev.witnesses || []), ...(ev.knownBy || [])], charKey, charName)) {
            visible.push(ev);
        } else {
            hidden.push(ev);
        }
    }
    return { visible, hidden };
}

/**
 * Strict Knowledge Boundary filter for Rumors & Intel.
 */
export function filterRumorsForCharacter(charKey, charName = '') {
    const s = getSettings();
    const known = [];
    const unknown = [];
    for (const r of s.world.rumors || []) {
        if (matchesCharacter(r.knownBy || [], charKey, charName)) {
            known.push(r);
        } else {
            unknown.push(r);
        }
    }
    return { known, unknown };
}

export function matchRelevantLore(queryText, maxItems = 6) {
    const s = getSettings();
    const entries = s.world.loreEntries || [];
    if (!entries.length) return [];
    const q = String(queryText || '').toLowerCase();

    const scored = entries.map((entry, idx) => {
        let score = 0;
        const kws = Array.isArray(entry.keywords) ? entry.keywords : [];
        for (const kw of kws) {
            const clean = String(kw || '').trim().toLowerCase();
            if (clean && q.includes(clean)) score += 3;
        }
        if (entry.title && q.includes(entry.title.toLowerCase())) score += 2;
        score += Math.max(0, 0.5 - idx * 0.02);
        return { score, entry };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxItems).map((x) => x.entry);
}

/**
 * Cleans Google AI Studio copy-paste artifacts (thinking tags, stray [1] search citations,
 * optional [HUD]...[/HUD] footer extraction, and accidental leading "CharName:" prefix).
 */
export function cleanAIStudioReply(rawText, characterName = '') {
    let text = String(rawText || '').trim();
    let extractedHud = null;

    // 1. Extract optional [HUD]{...}[/HUD] block if present
    const hudMatch = text.match(/\[HUD\]\s*(\{[\s\S]*?\})\s*\[\/HUD\]/i);
    if (hudMatch) {
        extractedHud = parseJsonLenient(hudMatch[1]);
        text = text.replace(hudMatch[0], '').trim();
    }

    // 2. Strip <thought>...</thought> or <thinking>...</thinking> blocks if copied accidentally
    text = text.replace(/<(?:thought|thinking)>[\s\S]*?<\/(?:thought|thinking)>/gi, '').trim();

    // 3. Strip inline web-search citation markers like [1], [2, 3]
    text = text.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '');

    // 4. Strip accidental leading "CharacterName:" prefix
    if (characterName) {
        const escaped = characterName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = text.replace(new RegExp(`^\\*{0,2}${escaped}\\*{0,2}\\s*:\\s*`, 'i'), '').trim();
    }

    return { cleanedText: text, extractedHud };
}

/**
 * Exports extension LoreEntries into SillyTavern's native World Info (.json) format.
 */
export function buildSTWorldInfoExport() {
    const s = getSettings();
    const entries = {};
    (s.world.loreEntries || []).forEach((item, idx) => {
        entries[String(idx)] = {
            uid: idx,
            key: Array.isArray(item.keywords) && item.keywords.length ? item.keywords : [item.title],
            keysecondary: [],
            comment: `${item.title} [${item.canonStatus || 'canon'}]`,
            content: item.content,
            constant: false,
            selective: true,
            order: 100,
            position: 0,
            disable: false,
            probability: 100,
            useProbability: true,
        };
    });
    return { entries };
}

export function parseJsonLenient(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch {
        // continue
    }
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch) {
        try {
            return JSON.parse(fenceMatch[1].trim());
        } catch {
            // continue
        }
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
            return JSON.parse(text.slice(firstBrace, lastBrace + 1));
        } catch {
            // continue
        }
    }
    return null;
}

export function estimateTokens(text) {
    return Math.max(1, Math.round(String(text || '').length / 4));
}

export function makeId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function resolveWebAiTarget(task = 'rp', overrideId = null) {
    const s = getSettings();
    const taskMap = {
        rp: s.targetRp || 'aistudio',
        media: s.targetMedia || 'aistudio',
        research: s.targetResearch || 'aistudio',
        utility: s.targetUtility || 'aistudio',
    };
    const chosenId = overrideId || taskMap[task] || 'aistudio';
    const preset = WEB_AI_TARGETS.find((t) => t.id === chosenId) || WEB_AI_TARGETS[0];
    let url = preset.url;
    if (preset.id === 'aistudio' && (s.aiStudioUrl || '').trim()) {
        url = s.aiStudioUrl.trim();
    } else if (preset.id === 'custom') {
        url = (s.customWebAiUrl || s.aiStudioUrl || 'https://aistudio.google.com/prompts/new_chat').trim();
    }
    return {
        id: preset.id,
        label: preset.label,
        url,
        windowName: `ailw_target_${preset.id}`,
    };
}

export async function callOptionalFreeApi(systemPrompt, userPrompt) {
    const s = getSettings();
    const provider = s.optionalApiProvider;
    const key = (s.optionalApiKey || '').trim();
    if (!provider || provider === 'none') {
        throw new Error('No optional API configured — use the $0 Copy -> Web AI workflow!');
    }
    if (provider !== 'openai_compat' && !key) {
        throw new Error('Add an optional free-tier API key in Coexistence & Sync, or use Copy -> Web AI.');
    }

    if (provider === 'gemini') {
        const model = (s.optionalApiModel || 'gemini-2.5-flash').trim();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
            }),
        });
        if (!resp.ok) {
            throw new Error(`Gemini API HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
        }
        const data = await resp.json();
        return (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    }

    if (provider === 'groq' || provider === 'openai_compat') {
        const isGroq = provider === 'groq';
        const baseUrl = isGroq
            ? 'https://api.groq.com/openai/v1/chat/completions'
            : (() => {
                  const raw = (s.optionalApiBaseUrl || '').trim().replace(/\/+$/, '');
                  if (!raw) throw new Error('Set Optional Custom Base URL (e.g., https://openrouter.ai/api/v1)');
                  return raw.endsWith('/chat/completions') ? raw : `${raw}/chat/completions`;
              })();
        const model = (s.optionalApiModel || (isGroq ? 'llama-3.3-70b-versatile' : '')).trim();
        if (!model) throw new Error('Set Optional Model ID for your custom OpenAI-compatible endpoint.');
        const headers = { 'Content-Type': 'application/json' };
        if (key) headers.Authorization = `Bearer ${key}`;
        const body = {
            model,
            temperature: 0.3,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
            ],
        };
        if (isGroq) body.response_format = { type: 'json_object' };
        const resp = await fetch(baseUrl, { method: 'POST', headers, body: JSON.stringify(body) });
        if (!resp.ok) {
            throw new Error(`${provider} HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
        }
        const data = await resp.json();
        return data?.choices?.[0]?.message?.content || '';
    }

    throw new Error(`Unsupported optional provider: ${provider}`);
}
