/**
 * Prompt Engines v2.0:
 * 1. Modular Living-World Injection (respects per-section coexistence toggles)
 * 2. Smart Split-Prompt / Delta Turn + Director's Cut Pacing Chips + OOC Steering
 * 3. Multimodal Research & Character Accuracy Dossier (Images, Video, Web)
 * 4. Voice & Writing Style DNA Extractor
 * 5. Character Canon Accuracy & OOC Drift Auditor
 * 6. Live Real-World / Fandom News Briefing (with In-World Newspaper/Radio option)
 * 7. Auto-Summarizer, Memory, Relationship & Continuity Extractor
 * 8. Off-Screen Living World Director Tick (Factions + NPCs + Rumors)
 * 9. Off-Screen Anime Cut-Away / Multi-POV Interlude Generator
 */

import {
    CANON_FANON_MODES,
    DIRECTOR_PACING_CHIPS,
    estimateTokens,
    filterEventsForCharacter,
    filterRumorsForCharacter,
    getActiveCharacterInfo,
    getCharacterKey,
    getCharacterProfile,
    getSettings,
    getSTContext,
    matchRelevantLore,
} from './state.js';

export function buildDirectorDirectiveBlock() {
    const s = getSettings();
    const activeIds = new Set(s.activePacingChips || []);
    const selected = DIRECTOR_PACING_CHIPS.filter((c) => activeIds.has(c.id));
    const lines = [];
    if (selected.length) {
        lines.push('[DIRECTOR PACING & STYLE DIRECTIVES]');
        for (const chip of selected) {
            lines.push(`- ${chip.label}: ${chip.text}`);
        }
    }
    if ((s.directorOocNote || '').trim()) {
        lines.push(`[ONE-TURN OOC DIRECTOR NOTE]\n${s.directorOocNote.trim()}`);
    }
    if (s.requestHudFooter) {
        lines.push(
            `[OPTIONAL SCENE HUD FOOTER]\nAt the very end of your reply, append a single-line JSON block inside [HUD]...[/HUD] with updated scene state:\n` +
                `[HUD]{"location":"...","weather":"...","tension":5,"characterMood":"...","characterCondition":"..."}[/HUD]`,
        );
    }
    return lines.join('\n\n');
}

/**
 * Builds modular living-world context respecting every coexistence toggle so it never
 * duplicates SillyTavern's built-in Summary, World Info, or other tracker extensions.
 */
export function buildLivingWorldInjection(recentQueryText = '') {
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const w = s.world;
    const sections = [];
    let hiddenEventsProtected = 0;

    sections.push(
        `[LIVING WORLD STATE]\n` +
            `World: ${w.name} (${w.genre})\n` +
            `In-World Time: ${w.inWorldTime}` +
            (w.settingSummary ? `\nSetting: ${w.settingSummary}` : ''),
    );

    if (s.injectHud && w.hud) {
        const h = w.hud;
        const threads = (h.activeThreads || []).length ? `\nActive Plot Threads: ${h.activeThreads.join(' | ')}` : '';
        const charState =
            h.characterMood || h.characterCondition
                ? `\nCharacter State: Mood=${h.characterMood || 'steady'} | Condition=${h.characterCondition || 'normal'}`
                : '';
        sections.push(
            `[SCENE HUD]\nLocation: ${h.location} | Weather: ${h.weather} | Tension: ${h.tension}/10${charState}${threads}`,
        );
    }

    if (s.injectSummary && w.rollingSummary) {
        sections.push(`[STORY CONTINUITY SUMMARY]\n${w.rollingSummary}`);
    }

    const members = active?.members || [];
    for (const ch of members) {
        const key = getCharacterKey(ch);
        const profile = getCharacterProfile(key, ch.name);
        const { visible, hidden } = filterEventsForCharacter(key, ch.name);
        const { known: knownRumors } = filterRumorsForCharacter(key, ch.name);
        hiddenEventsProtected += hidden.length;

        const charLines = [`[CHARACTER CONTEXT: ${ch.name}]`];
        if (profile.motivations) charLines.push(`- Independent Motivations: ${profile.motivations}`);
        const cfMode =
            CANON_FANON_MODES.find((m) => m.id === (profile.canonFanonMode || 'balanced')) ||
            CANON_FANON_MODES[1];
        charLines.push(`- Canon/Fanon Blend (${cfMode.label}): ${cfMode.rule}`);
        if (profile.canonVsFanon) charLines.push(`- Character Notes (Canon & Liked Fanon): ${profile.canonVsFanon}`);

        if (s.injectVoiceDna && profile.voiceDna) {
            const v = profile.voiceDna;
            const vParts = [
                v.cadence ? `Cadence: ${v.cadence}` : '',
                v.verbalTics ? `Verbal Tics: ${v.verbalTics}` : '',
                v.formality ? `Formality: ${v.formality}` : '',
                v.avoidPhrases ? `Avoid Phrases: ${v.avoidPhrases}` : '',
                v.calibrationNote ? `Active Drift Calibration: ${v.calibrationNote}` : '',
            ].filter(Boolean);
            if (vParts.length) {
                charLines.push(`- Voice DNA: ${vParts.join(' | ')}`);
            }
        }

        if (s.injectDossier && profile.visualDossiers && profile.visualDossiers.length) {
            charLines.push('- Verified Visual & Behavioral Dossier:');
            for (const d of profile.visualDossiers.slice(-3)) {
                charLines.push(
                    `  * (${d.mediaType}) Direct Observations: ${d.directObservations}` +
                        (d.mannerisms ? ` | Mannerisms: ${d.mannerisms}` : '') +
                        (d.inferredTraits ? ` | Inferred: ${d.inferredTraits}` : ''),
                );
            }
        }

        if (s.injectBoundaries && (profile.knowledgeExclusions || hidden.length > 0)) {
            charLines.push('- STRICT KNOWLEDGE BOUNDARY:');
            if (profile.knowledgeExclusions) {
                charLines.push(`  * EXPLICITLY DOES NOT KNOW: ${profile.knowledgeExclusions}`);
            }
            if (hidden.length > 0) {
                charLines.push(
                    `  * ${hidden.length} off-screen event(s) happened outside ${ch.name}'s knowledge; NEVER assume or leak unmentioned events.`,
                );
            }
        }

        if (s.injectEvents && visible.length) {
            charLines.push(`- Events Known to ${ch.name}:`);
            for (const ev of visible.slice(-8)) {
                charLines.push(
                    `  * [${ev.time || w.inWorldTime}] ${ev.title}: ${ev.description}` +
                        (ev.consequences ? ` (Consequences: ${ev.consequences})` : ''),
                );
            }
        }

        if (s.injectRumors && knownRumors.length) {
            charLines.push(`- Rumors & Intel ${ch.name} Has Heard (treat according to reliability, not absolute truth):`);
            for (const r of knownRumors.slice(-5)) {
                charLines.push(
                    `  * [${r.truthLevel}] ${r.title}: "${r.claim}" (source/spread by: ${r.spreadBy || 'word of mouth'})`,
                );
            }
        }

        if (profile.memories && profile.memories.length) {
            charLines.push(`- ${ch.name}'s Key Memories:`);
            for (const m of profile.memories.slice(-8)) {
                charLines.push(`  * (${m.layer || 'episodic'}, imp ${m.importance || 6}/10) ${m.summary}`);
            }
        }

        const relEntries = Object.entries(profile.relationships || {});
        if (relEntries.length) {
            charLines.push(`- ${ch.name}'s Relationships:`);
            for (const [target, r] of relEntries) {
                charLines.push(
                    `  * ${target} [${r.status || 'neutral'} | Trust ${r.trust ?? 0}, Affinity ${r.affinity ?? 0}]: ${r.notes || ''}`,
                );
            }
        }

        if (charLines.length > 1) sections.push(charLines.join('\n'));
    }

    if (s.injectLore) {
        const matchedLore = matchRelevantLore(recentQueryText, 6);
        if (matchedLore.length) {
            const loreLines = ['[VERIFIED LORE & LIVE RESEARCH]'];
            for (const l of matchedLore) {
                loreLines.push(
                    `- [${l.canonStatus || 'canon'} | conf ${Math.round((l.confidence ?? 0.85) * 100)}%] ${l.title}: ${l.content}`,
                );
            }
            sections.push(loreLines.join('\n'));
        }
    }

    const directorBlock = buildDirectorDirectiveBlock();
    if (directorBlock) sections.push(directorBlock);

    const text = sections.join('\n\n');
    return { text, hiddenEventsProtected, estimatedTokens: estimateTokens(text) };
}

/**
 * Builds Full Prompt, System-Only Prompt, and Smart Delta Turn Prompt for Google AI Studio.
 */
export function buildAIStudioBridgePrompts(capturedSTPrompt = null, draftUserMessage = '') {
    const ctx = getSTContext();
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const userName = ctx?.name1 || 'User';

    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recentSlice = chat.slice(-Math.max(4, Number(s.maxRecentMessages) || 24));
    const recentTextForLore =
        recentSlice
            .slice(-6)
            .map((m) => m.mes || '')
            .join(' ') +
        ' ' +
        draftUserMessage;

    const living = buildLivingWorldInjection(recentTextForLore);
    const directorBlock = buildDirectorDirectiveBlock();

    const sysParts = [];
    if (capturedSTPrompt && capturedSTPrompt.systemText) {
        sysParts.push(capturedSTPrompt.systemText);
    } else if (active?.members?.length) {
        for (const ch of active.members) {
            const d = ch.data || ch;
            const cardBlock = [`=== CHARACTER CARD: ${ch.name} ===`];
            if (d.description || ch.description) cardBlock.push(`Description:\n${d.description || ch.description}`);
            if (d.personality || ch.personality) cardBlock.push(`Personality:\n${d.personality || ch.personality}`);
            if (d.scenario || ch.scenario) cardBlock.push(`Scenario:\n${d.scenario || ch.scenario}`);
            if (d.mes_example || ch.mes_example) cardBlock.push(`Dialogue Examples:\n${d.mes_example || ch.mes_example}`);
            if (d.system_prompt) cardBlock.push(`Character System Prompt:\n${d.system_prompt}`);
            sysParts.push(cardBlock.join('\n\n'));
        }
    }

    const existingSys = sysParts.join('\n\n');
    if (!existingSys.includes('[LIVING WORLD STATE]')) {
        sysParts.push(living.text);
    }
    const systemInstructions = sysParts.filter(Boolean).join('\n\n').trim();

    let conversationBlock = '';
    if (capturedSTPrompt && capturedSTPrompt.conversationText) {
        conversationBlock = capturedSTPrompt.conversationText;
        if (draftUserMessage.trim() && !conversationBlock.includes(draftUserMessage.trim())) {
            conversationBlock += `\n\n${userName}: ${draftUserMessage.trim()}`;
        }
    } else {
        const lines = recentSlice.map((m) => {
            const speaker = m.is_user ? userName : m.name || active?.name || 'Character';
            return `${speaker}: ${m.mes || ''}`;
        });
        if (draftUserMessage.trim()) lines.push(`${userName}: ${draftUserMessage.trim()}`);
        conversationBlock = lines.join('\n\n');
    }

    const responderName = active?.isGroup
        ? `the active characters in ${active.groupName}`
        : active?.name || 'the character';

    const turnPrompt =
        (conversationBlock ? `=== RECENT CHAT TRANSCRIPT ===\n${conversationBlock}\n\n` : '') +
        `Write the next in-character response as ${responderName}. Respect strict knowledge boundaries and canon voice.`;

    const fullCombinedPrompt =
        `=== SYSTEM INSTRUCTIONS & LIVING WORLD ===\n${systemInstructions}\n\n${turnPrompt}`;

    // Smart Delta Turn Prompt (for ongoing AI Studio sessions — sends ONLY what's new!)
    const lastIdx = Math.min(chat.length, Math.max(0, Number(s.sessionMeta?.lastCopiedChatLength) || 0));
    const deltaMsgs = chat.slice(lastIdx);
    const deltaLines = deltaMsgs.map((m) => `${m.is_user ? userName : m.name || responderName}: ${m.mes || ''}`);
    if (draftUserMessage.trim()) deltaLines.push(`${userName}: ${draftUserMessage.trim()}`);
    const hudMini = s.injectHud
        ? `[Scene: ${s.world.inWorldTime} | ${s.world.hud.location} | Weather: ${s.world.hud.weather} | Tension ${s.world.hud.tension}/10]`
        : '';
    const deltaPrompt = [
        hudMini,
        directorBlock,
        deltaLines.length ? deltaLines.join('\n\n') : `${userName}: (Continue scene)`,
        `Respond in-character as ${responderName}.`,
    ]
        .filter(Boolean)
        .join('\n\n');

    return {
        systemInstructions,
        turnPrompt,
        fullCombinedPrompt,
        deltaPrompt,
        usedCapturedSTPrompt: Boolean(capturedSTPrompt),
        hiddenEventsProtected: living.hiddenEventsProtected,
        systemTokens: estimateTokens(systemInstructions),
        fullTokens: estimateTokens(fullCombinedPrompt),
        deltaTokens: estimateTokens(deltaPrompt),
    };
}

export function buildResearchDossierPrompt(mode = 'all', focusNotes = '') {
    const active = getActiveCharacterInfo();
    const charName = active?.primaryChar?.name || active?.name || 'this character';
    const existingDesc = active?.primaryChar?.data?.description || active?.primaryChar?.description || '';
    const profile = active?.primaryChar
        ? getCharacterProfile(getCharacterKey(active.primaryChar), charName)
        : null;
    const cfMode =
        CANON_FANON_MODES.find((m) => m.id === (profile?.canonFanonMode || 'balanced')) ||
        CANON_FANON_MODES[1];

    const modeInstructions = {
        image: 'Inspect the attached official artwork/sprites. Separate strictly visible physical details from cautious inferences.',
        video: 'Inspect the attached video/animation clip(s) (visuals + audio). Capture movement habits, gestures, micro-expressions, and vocal cadence.',
        web: 'Use Google Search grounding to gather verified, up-to-date canon lore, official personality traits, dialogue quotes, and notable community interpretations.',
        all: 'Combine attached image/video analysis with live Google Search grounding to construct a rich, accurate character dossier.',
    };

    return (
        `Build a verified Character Accuracy Dossier for "${charName}" to import into SillyTavern.\n` +
        `TASK: ${modeInstructions[mode] || modeInstructions.all}\n` +
        `CANON/FANON BLEND: ${cfMode.label} — ${cfMode.rule}\n` +
        (focusNotes.trim() ? `FOCUS: ${focusNotes.trim()}\n` : '') +
        (existingDesc ? `\nCURRENT CARD CONTEXT:\n${existingDesc.slice(0, 900)}\n` : '') +
        `\nSAFEGUARD: Strictly separate DIRECT OBSERVATIONS from INFERRED PERSONALITY TRAITS. ` +
        `Distinguish official canon from enriching community fanon (keep the good fanon that adds depth; flag only flat flanderization).\n\n` +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "media_type": "${mode}",\n` +
        `  "source_ref": "Sources/clips analyzed",\n` +
        `  "direct_observations": "Objective visual/audio appearance, gear, posture",\n` +
        `  "mannerisms_and_expressions": "Observed expressions, gestures, habits, vocal tone",\n` +
        `  "inferred_traits": "Cautious behavioral hypotheses marked as inferred",\n` +
        `  "canon_personality_summary": "Accurate canon personality and core motivations",\n` +
        `  "canon_dialogue_examples": "2-4 short authentic canon-style lines",\n` +
        `  "canon_vs_fanon_warnings": "Fanon exaggerations to avoid",\n` +
        `  "knowledge_exclusions": "Key facts this character does NOT know yet",\n` +
        `  "lore_entries": [{"title": "...", "keywords": ["..."], "content": "...", "canon_status": "canon", "confidence": 0.9}]\n` +
        `}`
    );
}

/**
 * Extracts a hyper-compact ~80-token Voice & Writing Style DNA Card from scripts, clips, or quotes.
 */
export function buildVoiceDnaPrompt(sampleText = '') {
    const active = getActiveCharacterInfo();
    const charName = active?.primaryChar?.name || active?.name || 'this character';
    return (
        `Extract a compact, hyper-accurate "Voice DNA Card" for "${charName}" from the attached clip/transcript or canon quotes below.\n` +
        (sampleText.trim() ? `\nDIALOGUE SAMPLES / SCRIPT:\n${sampleText.trim()}\n` : '\n(Analyze any attached audio/video clip or search official dialogue lines.)\n') +
        `\nReturn ONLY valid JSON:\n` +
        `{\n` +
        `  "cadence": "Sentence length, rhythm, pauses, directness (1 concise line)",\n` +
        `  "verbal_tics": "Signature habits, particles, fillers, or lack thereof",\n` +
        `  "formality": "Register, pronouns, politeness level toward strangers vs allies",\n` +
        `  "avoid_phrases": "Generic AI/out-of-character words or tones this character would NEVER use",\n` +
        `  "calibration_note": "Single highest-leverage instruction to nail their exact voice"\n` +
        `}`
    );
}

/**
 * Character Canon Accuracy & OOC Drift Auditor — scores recent RP replies against canon dossier.
 */
export function buildDriftAuditPrompt(replyCount = 5) {
    const ctx = getSTContext();
    const active = getActiveCharacterInfo();
    const ch = active?.primaryChar;
    const charName = ch?.name || 'Character';
    const profile = ch ? getCharacterProfile(getCharacterKey(ch), charName) : null;
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const recentCharMsgs = chat
        .filter((m) => !m.is_user)
        .slice(-Math.max(2, replyCount))
        .map((m, i) => `Reply ${i + 1}: ${m.mes || ''}`)
        .join('\n\n');

    const cfMode =
        CANON_FANON_MODES.find((m) => m.id === (profile?.canonFanonMode || 'balanced')) ||
        CANON_FANON_MODES[1];
    return (
        `You are a Roleplay Character Fidelity & Voice Drift Auditor for "${charName}".\n` +
        `CANON/FANON BLEND MODE: ${cfMode.label} — ${cfMode.rule}\n` +
        `Compare the recent RP replies below against the character's dossier, selected Canon/Fanon blend, and knowledge boundaries. Flag flat flanderization or generic AI tone, NOT enriching fanon allowed by the blend mode.\n\n` +
        `CANON PROFILE: ${(ch?.description || ch?.personality || 'Use official canon + search if needed').slice(0, 800)}\n` +
        `CHARACTER NOTES (CANON & FANON): ${profile?.canonVsFanon || 'Avoid flat flanderization or generic helpful-assistant tone.'}\n` +
        `KNOWLEDGE EXCLUSIONS: ${profile?.knowledgeExclusions || 'None specified'}\n\n` +
        `RECENT RP REPLIES:\n${recentCharMsgs || '(No character replies in chat yet.)'}\n\n` +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "canon_score": 85,\n` +
        `  "strengths": ["What felt genuinely in-character"],\n` +
        `  "drift_issues": ["Specific OOC habits, fanon cliches, or tone drift spotted"],\n` +
        `  "knowledge_leaks": ["Any secret/exclusion leaked, or empty list"],\n` +
        `  "calibration_note": "One crisp corrective instruction (<=25 words) to inject into the next turn to snap voice back to 100% canon"\n` +
        `}`
    );
}

/**
 * Live Real-World / Geopolitics / Fandom News Briefing (with optional In-World Broadcast!).
 */
export function buildNewsBriefingPrompt(topic, inWorldStyle = true) {
    const s = getSettings();
    return (
        `Use Google Search grounding to research up-to-date, verified information on:\n"${topic}"\n\n` +
        (inWorldStyle
            ? `World Context: ${s.world.name} (${s.world.genre}). Also write a short in-world newspaper/radio bulletin adapting these developments naturally!\n`
            : '') +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "title": "Concise Lorebook Title",\n` +
        `  "keywords": ["keyword1", "keyword2", "keyword3"],\n` +
        `  "verified_summary": "Accurate, dated factual summary (4-6 sentences)",\n` +
        `  "canon_status": "real_world | canon | fandom",\n` +
        `  "confidence": 0.9,\n` +
        `  "sources": ["Source name or URL"],\n` +
        `  "in_world_bulletin": "Optional short in-world radio/news snippet characters could hear publicly"\n` +
        `}`
    );
}

export function buildSummarizePrompt(messageCount = 12) {
    const ctx = getSTContext();
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const userName = ctx?.name1 || 'User';
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const slice = chat.slice(-Math.max(2, messageCount));
    const transcript = slice
        .map((m) => `${m.is_user ? userName : m.name || active?.name || 'Character'}: ${m.mes || ''}`)
        .join('\n\n');
    const participants = (active?.members || []).map((c) => c.name);
    const recentEvents = (s.world.events || [])
        .slice(-8)
        .map((e) => `- [${e.time}] ${e.title} (${e.visibility}): ${e.description}`)
        .join('\n');

    const systemPrompt =
        `You are a Roleplay Auto-Summarizer, HUD Tracker, Memory Extractor & Continuity Auditor.\n` +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "updated_rolling_summary": "Concise 3-6 sentence chronological recap",\n` +
        `  "new_in_world_time": "Updated time if time passed, else empty string",\n` +
        `  "hud_update": {"location": "...", "weather": "...", "tension": 4, "characterMood": "...", "characterCondition": "...", "new_threads": ["optional new active plot thread"]},\n` +
        `  "events": [{"title": "...", "description": "...", "consequences": "...", "visibility": "witnesses_only | public", "witnesses": ["Names"]}],\n` +
        `  "memories": [{"character": "Name or ACTIVE", "layer": "episodic | semantic | relationship", "summary": "...", "importance": 7}],\n` +
        `  "relationship_updates": [{"target": "${userName}", "trust_delta": 0, "affinity_delta": 0, "status": "ally|neutral|suspicious|close|rival", "notes": "..."}],\n` +
        `  "continuity_warnings": ["Any contradiction or knowledge leak"]\n` +
        `}`;

    const userPrompt =
        `World: ${s.world.name} | Time: ${s.world.inWorldTime}\n` +
        `Present Characters: ${participants.join(', ') || 'Active Character'}\n` +
        `Previous Summary: ${s.world.rollingSummary || 'None yet.'}\n` +
        `Recent Events:\n${recentEvents || 'None yet.'}\n\n` +
        `=== TRANSCRIPT (${slice.length} msgs) ===\n${transcript}`;

    return { systemPrompt, userPrompt, combined: `${systemPrompt}\n\n${userPrompt}`, messageCount: slice.length };
}

export function buildWorldTickPrompt(elapsedTime = '6 hours', focusHint = '') {
    const s = getSettings();
    const w = s.world;
    const charList = Object.values(s.characters || {})
        .map((c) => `- ${c.name}: Motivations=${c.motivations || 'Independent'} | Exclusions=${c.knowledgeExclusions || 'None'}`)
        .join('\n');
    const factionList = (w.factions || [])
        .map((f) => `- ${f.name}: Goals=${f.goals} | Status=${f.status || 'Active'}`)
        .join('\n');
    const recentEvents = (w.events || [])
        .slice(-10)
        .map((e) => `- [${e.time}] ${e.title} (${e.visibility}): ${e.description}`)
        .join('\n');

    const systemPrompt =
        `You are the World Director of an autonomous living roleplay universe.\n` +
        `Events have consequences, information spreads unevenly (including distorted rumors!), and factions/NPCs act independently.\n` +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "new_in_world_time": "Updated time label",\n` +
        `  "world_events": [{"title": "...", "description": "...", "consequences": "...", "visibility": "public|witnesses_only", "witnesses": ["Names"]}],\n` +
        `  "npc_interactions": [{"participants": ["NPC A", "NPC B"], "dialogue_excerpt": "2-4 lines", "outcome": "...", "visibility": "witnesses_only|public"}],\n` +
        `  "new_rumors": [{"title": "...", "claim": "What people are whispering", "truth_level": "verified_fact|distorted_rumor|disinformation", "spread_by": "Faction or NPC", "known_by": ["Names or public"]}]\n` +
        `}`;

    const userPrompt =
        `World: ${w.name} (${w.genre}) | Time: ${w.inWorldTime} -> +${elapsedTime}\n` +
        `Focus Hint: ${focusHint || 'Organic autonomous developments'}\n` +
        `Factions:\n${factionList || 'None'}\n\n` +
        `Tracked NPCs:\n${charList || 'None'}\n\n` +
        `Recent Events:\n${recentEvents || 'None'}`;

    return { systemPrompt, userPrompt, combined: `${systemPrompt}\n\n${userPrompt}` };
}

/**
 * Off-Screen Anime Cut-Away / Multi-POV Interlude Generator (reader sees it; protagonist does NOT!).
 */
export function buildInterludePrompt(participantsText, premise = '') {
    const s = getSettings();
    const w = s.world;
    const names = participantsText
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

    const charBlocks = names.map((n) => {
        const match = Object.values(s.characters || {}).find(
            (c) => c.name.toLowerCase().includes(n.toLowerCase()) || n.toLowerCase().includes(c.name.toLowerCase()),
        );
        if (!match) return `- ${n}: (Act strictly in-character based on canon and current events.)`;
        const { visible } = filterEventsForCharacter(match.key, match.name);
        return (
            `- ${match.name}: Motivations=${match.motivations || 'Independent'} | ` +
            `Does NOT know=${match.knowledgeExclusions || 'None'} | ` +
            `Known events=${visible.slice(-4).map((e) => e.title).join('; ') || 'Public baseline'}`
        );
    });

    return (
        `Write a vivid, concise OFF-SCREEN INTERLUDE (like an anime cut-away scene) in "${w.name}" at ${w.inWorldTime}.\n` +
        `IMPORTANT: The protagonist is NOT present. Characters ONLY know their own knowledge boundaries below.\n` +
        `Participants: ${names.join(', ') || 'Two key NPCs'}\n` +
        (premise.trim() ? `Premise / Spark: ${premise.trim()}\n` : '') +
        `\nCHARACTER KNOWLEDGE & MOTIVATIONS:\n${charBlocks.join('\n') || 'Use established world canon.'}\n\n` +
        `Return ONLY valid JSON:\n` +
        `{\n` +
        `  "title": "Atmospheric Interlude Title",\n` +
        `  "participants": [${names.map((n) => JSON.stringify(n)).join(', ')}],\n` +
        `  "scene_text": "2-4 vivid paragraphs of off-screen dialogue and action",\n` +
        `  "secret_outcome_event": {"title": "Short factual consequence", "description": "What actually resulted off-screen", "visibility": "witnesses_only"}\n` +
        `}`
    );
}
