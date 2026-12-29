/**
 * AI Studio Living World Bridge v2.0 — Native SillyTavern Extension
 * Zero-conflict architecture: strictly namespaced DOM/CSS, read-only prompt capture,
 * modular coexistence toggles, Slash Commands (/ailw-*), and GitHub 1-click install ready.
 */

import {
    buildAIStudioBridgePrompts,
    buildDriftAuditPrompt,
    buildInterludePrompt,
    buildLivingWorldInjection,
    buildNewsBriefingPrompt,
    buildResearchDossierPrompt,
    buildSummarizePrompt,
    buildVoiceDnaPrompt,
    buildWorldTickPrompt,
} from './prompts.js';
import {
    buildSTWorldInfoExport,
    callOptionalFreeApi,
    CANON_FANON_MODES,
    cleanAIStudioReply,
    DIRECTOR_PACING_CHIPS,
    EXTENSION_PROMPT_KEY,
    filterEventsForCharacter,
    filterRumorsForCharacter,
    getActiveCharacterInfo,
    getCharacterKey,
    getCharacterProfile,
    getSettings,
    getSTContext,
    makeId,
    MODULE_NAME,
    parseJsonLenient,
    resolveWebAiTarget,
    saveSettings,
    WEB_AI_TARGETS,
} from './state.js';

let lastCapturedPrompt = null;
let activeTab = 'bridge';
let initialized = false;

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function notify(msg, type = 'info') {
    if (typeof toastr !== 'undefined' && typeof toastr[type] === 'function') {
        toastr[type](msg, 'AI Studio Bridge');
    } else {
        console.log(`[AI Studio Bridge] (${type}) ${msg}`);
    }
}

async function copyToClipboard(text) {
    if (!text) return false;
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // Fallback below for Termux http://127.0.0.1
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch {
        return false;
    }
}

function openTargetWebAI(task = 'rp', overrideId = null) {
    const target = resolveWebAiTarget(task, overrideId);
    window.open(target.url, target.windowName);
    return target;
}

function getDraftTextareaValue() {
    const el = document.getElementById('send_textarea');
    return el ? el.value || '' : '';
}

function clearDraftTextarea() {
    const el = document.getElementById('send_textarea');
    if (el) {
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

function getUnsummarizedCount() {
    const ctx = getSTContext();
    const s = getSettings();
    const total = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
    return Math.max(0, total - (Number(s.world.lastSummarizedCount) || 0));
}

function markSessionCopied() {
    const ctx = getSTContext();
    const s = getSettings();
    s.sessionMeta.lastCopiedChatLength = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
    s.sessionMeta.lastCopiedAt = Date.now();
    saveSettings();
}

function refreshExtensionPrompt() {
    const ctx = getSTContext();
    const s = getSettings();
    if (!ctx || typeof ctx.setExtensionPrompt !== 'function') return;

    if (!s.enabled || !s.autoInjectToST) {
        ctx.setExtensionPrompt(EXTENSION_PROMPT_KEY, '', 1, 0);
        return;
    }

    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    const recentText = chat
        .slice(-5)
        .map((m) => m.mes || '')
        .join(' ');
    const { text } = buildLivingWorldInjection(recentText);
    const pos = ctx.extension_prompt_types?.IN_PROMPT ?? 1;
    const depth = Number(s.injectionDepth) || 1;
    const role = ctx.extension_prompt_roles?.SYSTEM ?? 0;
    ctx.setExtensionPrompt(EXTENSION_PROMPT_KEY, text, pos, depth, false, role);
}

function applyHudObject(hudObj) {
    if (!hudObj || typeof hudObj !== 'object') return;
    const s = getSettings();
    const h = s.world.hud;
    if (hudObj.location) h.location = String(hudObj.location);
    if (hudObj.weather) h.weather = String(hudObj.weather);
    if (hudObj.tension !== undefined && !Number.isNaN(Number(hudObj.tension))) {
        h.tension = Math.max(1, Math.min(10, Number(hudObj.tension)));
    }
    if (hudObj.characterMood) h.characterMood = String(hudObj.characterMood);
    if (hudObj.characterCondition) h.characterCondition = String(hudObj.characterCondition);
    if (Array.isArray(hudObj.new_threads)) {
        for (const t of hudObj.new_threads) {
            const clean = String(t || '').trim();
            if (clean && !h.activeThreads.includes(clean)) h.activeThreads.push(clean);
        }
    }
    saveSettings();
    renderHudStrip();
}

async function injectReplyIntoSillyTavern(replyText, includeDraftUserMsg = true) {
    const ctx = getSTContext();
    const s = getSettings();
    if (!ctx || !Array.isArray(ctx.chat)) {
        notify('Open a character or group chat in SillyTavern first!', 'warning');
        return false;
    }

    const active = getActiveCharacterInfo();
    const targetChar = active?.primaryChar;
    const charName = targetChar?.name || ctx.name2 || 'Character';

    let finalReply = String(replyText || '').trim();
    if (s.smartCleanReply) {
        const { cleanedText, extractedHud } = cleanAIStudioReply(finalReply, charName);
        finalReply = cleanedText;
        if (extractedHud) {
            applyHudObject(extractedHud);
            notify('Auto-updated Scene HUD from reply!', 'info');
        }
    }

    if (!finalReply) {
        notify('Paste Google AI Studio’s reply first.', 'warning');
        return false;
    }

    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const draft = getDraftTextareaValue().trim();
    if (includeDraftUserMsg && draft) {
        const lastMsg = ctx.chat[ctx.chat.length - 1];
        if (!lastMsg || !lastMsg.is_user || lastMsg.mes.trim() !== draft) {
            const userMsg = {
                name: ctx.name1 || 'User',
                is_user: true,
                is_system: false,
                send_date: nowStr,
                mes: draft,
                extra: { source: 'ai_studio_bridge_user' },
            };
            ctx.chat.push(userMsg);
            if (typeof ctx.addOneMessage === 'function') ctx.addOneMessage(userMsg);
            clearDraftTextarea();
        }
    }

    const aiMsg = {
        name: charName,
        is_user: false,
        is_system: false,
        send_date: nowStr,
        mes: finalReply,
        force_avatar: targetChar?.avatar ? `/characters/${encodeURIComponent(targetChar.avatar)}` : undefined,
        extra: { source: 'google_ai_studio_bridge', api: 'google_ai_studio_manual' },
    };
    ctx.chat.push(aiMsg);
    if (typeof ctx.addOneMessage === 'function') ctx.addOneMessage(aiMsg);

    if (typeof ctx.saveChat === 'function') await ctx.saveChat();
    else if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional();

    // Clear one-turn OOC steering note after turn completes
    if (s.directorOocNote) {
        s.directorOocNote = '';
        saveSettings();
    }

    // Harmonious interop with Expressions, TTS, and Tracker extensions (opt-out toggleable)
    if (s.emitMessageReceivedOnInject && ctx.eventSource && ctx.eventTypes?.MESSAGE_RECEIVED) {
        try {
            await ctx.eventSource.emit(ctx.eventTypes.MESSAGE_RECEIVED, ctx.chat.length - 1);
        } catch {
            // Non-fatal
        }
    }

    markSessionCopied();
    renderQuickBar();
    refreshExtensionPrompt();
    notify(`Injected ${charName}'s reply into SillyTavern!`, 'success');
    return true;
}

// ============================================================================
// JSON Importers (Dossier, Voice DNA, Drift Audit, Summary, World Tick, Interlude, News)
// ============================================================================

async function applyDossierJson(rawText, alsoMergeCardFields = false) {
    const parsed = parseJsonLenient(rawText);
    if (!parsed || typeof parsed !== 'object') {
        notify('Could not parse JSON. Copy AI Studio’s JSON block and try again.', 'error');
        return null;
    }

    const ctx = getSTContext();
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const targetChar = active?.primaryChar;
    if (!targetChar) {
        notify('Open a character chat first.', 'warning');
        return null;
    }

    const key = getCharacterKey(targetChar);
    const profile = getCharacterProfile(key, targetChar.name);

    const dossier = {
        id: makeId('vis'),
        mediaType: String(parsed.media_type || 'multimodal'),
        sourceRef: String(parsed.source_ref || ''),
        directObservations: String(parsed.direct_observations || ''),
        mannerisms: String(parsed.mannerisms_and_expressions || ''),
        inferredTraits: String(parsed.inferred_traits || ''),
        canonNotes: String(parsed.canon_personality_summary || ''),
        dialogueExamples: String(parsed.canon_dialogue_examples || ''),
        updatedAt: new Date().toISOString(),
    };
    profile.visualDossiers.push(dossier);
    if (profile.visualDossiers.length > 10) profile.visualDossiers = profile.visualDossiers.slice(-10);

    if (parsed.canon_vs_fanon_warnings) profile.canonVsFanon = String(parsed.canon_vs_fanon_warnings);
    if (parsed.knowledge_exclusions) {
        profile.knowledgeExclusions = profile.knowledgeExclusions
            ? `${profile.knowledgeExclusions}\n${parsed.knowledge_exclusions}`
            : String(parsed.knowledge_exclusions);
    }
    if (parsed.canon_personality_summary && !profile.motivations) {
        profile.motivations = String(parsed.canon_personality_summary).slice(0, 320);
    }

    let loreAdded = 0;
    if (Array.isArray(parsed.lore_entries)) {
        for (const item of parsed.lore_entries.slice(0, 8)) {
            if (!item?.content) continue;
            s.world.loreEntries.push({
                id: makeId('lore'),
                title: String(item.title || targetChar.name),
                keywords: Array.isArray(item.keywords) ? item.keywords.map(String) : [targetChar.name],
                content: String(item.content),
                canonStatus: String(item.canon_status || 'canon'),
                confidence: Number(item.confidence ?? 0.85),
                sources: dossier.sourceRef ? [dossier.sourceRef] : [],
            });
            loreAdded++;
        }
    }

    saveSettings();
    if (ctx && typeof ctx.writeExtensionField === 'function' && active.characterId !== undefined) {
        try {
            await ctx.writeExtensionField(active.characterId, MODULE_NAME, profile);
        } catch {
            // Non-fatal
        }
    }

    let cardMerged = false;
    if (alsoMergeCardFields && ctx && targetChar.avatar && typeof ctx.getRequestHeaders === 'function') {
        try {
            const appendedNotes = [
                '\n\n[Verified AI Studio Dossier]',
                dossier.directObservations ? `Appearance/Visuals: ${dossier.directObservations}` : '',
                dossier.mannerisms ? `Mannerisms & Expressions: ${dossier.mannerisms}` : '',
                parsed.canon_vs_fanon_warnings ? `Canon Safeguards: ${parsed.canon_vs_fanon_warnings}` : '',
            ]
                .filter(Boolean)
                .join('\n');
            const newDesc = `${targetChar.description || ''}${appendedNotes}`.trim();
            const newExamples = dossier.dialogueExamples
                ? `${targetChar.mes_example || ''}\n${dossier.dialogueExamples}`.trim()
                : targetChar.mes_example || '';

            const resp = await fetch('/api/characters/merge-attributes', {
                method: 'POST',
                headers: ctx.getRequestHeaders(),
                body: JSON.stringify({ avatar: targetChar.avatar, description: newDesc, mes_example: newExamples }),
            });
            if (resp.ok) {
                targetChar.description = newDesc;
                targetChar.mes_example = newExamples;
                if (targetChar.data) {
                    targetChar.data.description = newDesc;
                    targetChar.data.mes_example = newExamples;
                }
                cardMerged = true;
            }
        } catch {
            // Non-fatal
        }
    }

    refreshExtensionPrompt();
    notify(`Updated ${targetChar.name}'s dossier (+${loreAdded} lore${cardMerged ? ', merged into ST card' : ''})`, 'success');
    return { dossier, loreAdded, cardMerged };
}

function applyVoiceDnaJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    const active = getActiveCharacterInfo();
    if (!parsed || !active?.primaryChar) {
        notify('Open a character chat and paste valid Voice DNA JSON.', 'error');
        return null;
    }
    const prof = getCharacterProfile(getCharacterKey(active.primaryChar), active.primaryChar.name);
    prof.voiceDna = {
        ...prof.voiceDna,
        cadence: String(parsed.cadence || prof.voiceDna.cadence || ''),
        verbalTics: String(parsed.verbal_tics || prof.voiceDna.verbalTics || ''),
        formality: String(parsed.formality || prof.voiceDna.formality || ''),
        avoidPhrases: String(parsed.avoid_phrases || prof.voiceDna.avoidPhrases || ''),
        calibrationNote: String(parsed.calibration_note || prof.voiceDna.calibrationNote || ''),
    };
    saveSettings();
    refreshExtensionPrompt();
    notify(`Pinned Voice DNA Card for ${active.primaryChar.name}!`, 'success');
    return prof.voiceDna;
}

function applyDriftAuditJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    const active = getActiveCharacterInfo();
    if (!parsed || !active?.primaryChar) {
        notify('Open a character chat and paste valid Drift Audit JSON.', 'error');
        return null;
    }
    const prof = getCharacterProfile(getCharacterKey(active.primaryChar), active.primaryChar.name);
    if (parsed.canon_score !== undefined) prof.voiceDna.lastAuditScore = Number(parsed.canon_score);
    if (parsed.calibration_note) prof.voiceDna.calibrationNote = String(parsed.calibration_note);
    saveSettings();
    refreshExtensionPrompt();
    notify(`Canon Score: ${parsed.canon_score ?? '?'}/100 — Calibration note active!`, 'success');
    return parsed;
}

function applySummaryJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    if (!parsed || typeof parsed !== 'object') {
        notify('Could not parse summary JSON.', 'error');
        return null;
    }
    const ctx = getSTContext();
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const members = active?.members || [];

    if (parsed.updated_rolling_summary) s.world.rollingSummary = String(parsed.updated_rolling_summary);
    if (parsed.new_in_world_time) s.world.inWorldTime = String(parsed.new_in_world_time);
    if (parsed.hud_update) applyHudObject(parsed.hud_update);

    let eventsAdded = 0;
    const defaultWitnesses = members.map((m) => getCharacterKey(m));
    for (const ev of (parsed.events || []).slice(0, 8)) {
        if (!ev?.description) continue;
        const wList = Array.isArray(ev.witnesses) && ev.witnesses.length ? ev.witnesses.map(String) : defaultWitnesses;
        s.world.events.push({
            id: makeId('ev'),
            time: s.world.inWorldTime,
            title: String(ev.title || 'Scene Event'),
            description: String(ev.description),
            consequences: String(ev.consequences || ''),
            visibility: ev.visibility === 'public' ? 'public' : 'witnesses_only',
            witnesses: wList,
            knownBy: [...wList],
            source: 'auto_summary',
        });
        eventsAdded++;
    }

    let memsAdded = 0;
    for (const m of (parsed.memories || []).slice(0, 12)) {
        if (!m?.summary) continue;
        const label = String(m.character || 'ACTIVE').toLowerCase();
        const matched =
            label === 'active' || label === 'all'
                ? members
                : members.filter((c) => c.name.toLowerCase().includes(label) || label.includes(c.name.toLowerCase()));
        for (const ch of matched.length ? matched : members) {
            const prof = getCharacterProfile(getCharacterKey(ch), ch.name);
            prof.memories.push({
                id: makeId('mem'),
                layer: String(m.layer || 'episodic'),
                summary: String(m.summary),
                importance: Math.max(1, Math.min(10, Number(m.importance) || 6)),
                time: s.world.inWorldTime,
            });
            if (prof.memories.length > 40) prof.memories = prof.memories.slice(-40);
            memsAdded++;
        }
    }

    let relsUpdated = 0;
    if (Array.isArray(parsed.relationship_updates) && active?.primaryChar) {
        const prof = getCharacterProfile(getCharacterKey(active.primaryChar), active.primaryChar.name);
        for (const r of parsed.relationship_updates.slice(0, 8)) {
            if (!r?.target) continue;
            const tgt = String(r.target);
            const cur = prof.relationships[tgt] || { trust: 0, affinity: 0, status: 'neutral', notes: '' };
            cur.trust = Math.max(-100, Math.min(100, (cur.trust || 0) + (Number(r.trust_delta) || 0)));
            cur.affinity = Math.max(-100, Math.min(100, (cur.affinity || 0) + (Number(r.affinity_delta) || 0)));
            if (r.status) cur.status = String(r.status);
            if (r.notes) cur.notes = cur.notes ? `${cur.notes}; ${r.notes}` : String(r.notes);
            prof.relationships[tgt] = cur;
            relsUpdated++;
        }
    }

    s.world.lastSummarizedCount = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
    saveSettings();
    refreshExtensionPrompt();
    renderQuickBar();
    renderHudStrip();
    notify(`Synced: +${eventsAdded} events, +${memsAdded} memories, ${relsUpdated} rel updates`, 'success');
    return { eventsAdded, memsAdded, relsUpdated, warnings: parsed.continuity_warnings || [] };
}

function applyWorldTickJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    if (!parsed || typeof parsed !== 'object') {
        notify('Could not parse World Director JSON.', 'error');
        return null;
    }
    const s = getSettings();
    if (parsed.new_in_world_time) s.world.inWorldTime = String(parsed.new_in_world_time);

    let evCount = 0;
    for (const ev of (parsed.world_events || []).slice(0, 5)) {
        if (!ev?.description) continue;
        const wList = Array.isArray(ev.witnesses) ? ev.witnesses.map(String) : [];
        s.world.events.push({
            id: makeId('ev'),
            time: s.world.inWorldTime,
            title: String(ev.title || 'Off-Screen Event'),
            description: String(ev.description),
            consequences: String(ev.consequences || ''),
            visibility: ev.visibility === 'public' ? 'public' : 'witnesses_only',
            witnesses: wList,
            knownBy: [...wList],
            source: 'world_tick',
        });
        evCount++;
    }
    for (const inter of (parsed.npc_interactions || []).slice(0, 4)) {
        if (!inter) continue;
        const pList = Array.isArray(inter.participants) ? inter.participants.map(String) : [];
        s.world.events.push({
            id: makeId('npc'),
            time: s.world.inWorldTime,
            title: `Off-Screen NPC Talk: ${pList.join(' & ') || 'NPCs'}`,
            description: `${inter.dialogue_excerpt || ''}\nOutcome: ${inter.outcome || ''}`.trim(),
            consequences: String(inter.outcome || ''),
            visibility: inter.visibility === 'public' ? 'public' : 'witnesses_only',
            witnesses: pList,
            knownBy: [...pList],
            source: 'npc_tick',
        });
        evCount++;
    }
    let rumorCount = 0;
    for (const r of (parsed.new_rumors || []).slice(0, 4)) {
        if (!r?.claim) continue;
        s.world.rumors.push({
            id: makeId('rum'),
            time: s.world.inWorldTime,
            title: String(r.title || 'Whispered Rumor'),
            claim: String(r.claim),
            truthLevel: String(r.truth_level || 'distorted_rumor'),
            spreadBy: String(r.spread_by || 'locals'),
            knownBy: Array.isArray(r.known_by) ? r.known_by.map(String) : ['public'],
        });
        rumorCount++;
    }

    saveSettings();
    refreshExtensionPrompt();
    renderHudStrip();
    notify(`World advanced to "${s.world.inWorldTime}" (+${evCount} events, +${rumorCount} rumors)`, 'success');
    return { evCount, rumorCount };
}

function applyInterludeJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    if (!parsed || !parsed.scene_text) {
        notify('Could not parse Interlude JSON (missing scene_text).', 'error');
        return null;
    }
    const s = getSettings();
    const participants = Array.isArray(parsed.participants) ? parsed.participants.map(String) : [];
    s.world.interludes.push({
        id: makeId('int'),
        time: s.world.inWorldTime,
        title: String(parsed.title || 'Off-Screen Interlude'),
        participants,
        sceneText: String(parsed.scene_text),
        secretFromProtagonist: true,
    });
    if (parsed.secret_outcome_event?.description) {
        s.world.events.push({
            id: makeId('ev'),
            time: s.world.inWorldTime,
            title: String(parsed.secret_outcome_event.title || parsed.title || 'Interlude Outcome'),
            description: String(parsed.secret_outcome_event.description),
            consequences: '',
            visibility: parsed.secret_outcome_event.visibility === 'public' ? 'public' : 'witnesses_only',
            witnesses: participants,
            knownBy: [...participants],
            source: 'interlude',
        });
    }
    saveSettings();
    refreshExtensionPrompt();
    notify(`Saved off-screen interlude "${parsed.title || 'Interlude'}"!`, 'success');
    return parsed;
}

function applyNewsBriefingJson(rawText) {
    const parsed = parseJsonLenient(rawText);
    if (!parsed || !parsed.verified_summary) {
        notify('Could not parse News Briefing JSON.', 'error');
        return null;
    }
    const s = getSettings();
    s.world.loreEntries.push({
        id: makeId('lore'),
        title: String(parsed.title || 'Live News Briefing'),
        keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String) : ['news'],
        content: String(parsed.verified_summary),
        canonStatus: String(parsed.canon_status || 'real_world'),
        confidence: Number(parsed.confidence ?? 0.9),
        sources: Array.isArray(parsed.sources) ? parsed.sources.map(String) : [],
    });
    if (parsed.in_world_bulletin) {
        s.world.events.push({
            id: makeId('news'),
            time: s.world.inWorldTime,
            title: `Broadcast: ${parsed.title || 'World Bulletin'}`,
            description: String(parsed.in_world_bulletin),
            consequences: 'Publicly broadcast across the setting.',
            visibility: 'public',
            witnesses: [],
            knownBy: [],
            source: 'news_briefing',
        });
    }
    saveSettings();
    refreshExtensionPrompt();
    notify(`Saved "${parsed.title}" to Lorebook & Public Broadcast!`, 'success');
    return parsed;
}

// ============================================================================
// UI: Optional Scene HUD Strip + Non-Intrusive Quick Bar + 6-Tab Modal
// ============================================================================

function renderHudStrip() {
    let strip = document.getElementById('ailw-hud-strip');
    const s = getSettings();
    if (!s.enabled || !s.showSceneHudBar) {
        if (strip) strip.style.display = 'none';
        return;
    }
    if (!strip) {
        const anchor = document.getElementById('ailw-quickbar') || document.getElementById('send_form');
        if (!anchor || !anchor.parentNode) return;
        strip = document.createElement('div');
        strip.id = 'ailw-hud-strip';
        anchor.parentNode.insertBefore(strip, anchor);
    }
    const h = s.world.hud;
    const tColor = h.tension >= 7 ? 'ailw-pill-danger' : h.tension >= 4 ? 'ailw-pill-warn' : 'ailw-pill-ok';
    strip.style.display = 'flex';
    strip.innerHTML = `
        <div class="ailw-hud-items">
            <span><i class="fa-solid fa-clock"></i> ${esc(s.world.inWorldTime)}</span>
            <span><i class="fa-solid fa-location-dot"></i> ${esc(h.location)}</span>
            <span><i class="fa-solid fa-cloud"></i> ${esc(h.weather)}</span>
            <span class="ailw-pill ${tColor}">Tension ${h.tension}/10</span>
            ${h.characterMood ? `<span class="ailw-pill">${esc(h.characterMood)}</span>` : ''}
        </div>
        <button type="button" class="ailw-btn ailw-btn-sm" id="ailw-hud-edit-btn">Edit HUD</button>
    `;
    strip.querySelector('#ailw-hud-edit-btn').addEventListener('click', () => openModal('summary'));
}

function renderQuickBar() {
    let bar = document.getElementById('ailw-quickbar');
    const s = getSettings();

    if (!s.enabled || s.quickBarMode === 'drawer_only') {
        if (bar) bar.style.display = 'none';
        return;
    }

    if (!bar) {
        const sendForm = document.getElementById('send_form') || document.getElementById('form_sheld');
        if (!sendForm || !sendForm.parentNode) return;
        bar = document.createElement('div');
        bar.id = 'ailw-quickbar';
        sendForm.parentNode.insertBefore(bar, sendForm);
    }

    const unsumm = getUnsummarizedCount();
    const showBadge = unsumm >= (Number(s.summarizeThreshold) || 8);
    bar.style.display = 'flex';

    if (s.quickBarMode === 'mini') {
        const rpTarget = resolveWebAiTarget('rp');
        bar.className = 'ailw-mini';
        bar.innerHTML = `
            <div class="ailw-qb-group">
                <button type="button" class="ailw-btn ailw-btn-sm ailw-btn-primary" id="ailw-qb-copy" title="Copy prompt & open ${esc(rpTarget.label)}">
                    <i class="fa-solid fa-paper-plane"></i> ${esc(rpTarget.label)}
                </button>
                <button type="button" class="ailw-btn ailw-btn-sm ailw-btn-emerald" id="ailw-qb-paste" title="Paste Web AI reply into chat">
                    <i class="fa-solid fa-paste"></i> Paste
                </button>
                <button type="button" class="ailw-btn ailw-btn-sm" id="ailw-qb-open-hub" title="Open Living World Bridge Hub">
                    <i class="fa-solid fa-earth-asia"></i> Hub ${showBadge ? `<span class="ailw-badge">${unsumm}</span>` : ''}
                </button>
            </div>
        `;
        bar.querySelector('#ailw-qb-copy').addEventListener('click', quickCopyFullAndOpen);
        bar.querySelector('#ailw-qb-paste').addEventListener('click', () => openModal('bridge', true));
        bar.querySelector('#ailw-qb-open-hub').addEventListener('click', () => openModal('bridge'));
        return;
    }

    // Full bar mode
    const rpTarget = resolveWebAiTarget('rp');
    bar.className = '';
    bar.innerHTML = `
        <div class="ailw-qb-group">
            <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-qb-copy"><i class="fa-solid fa-paper-plane"></i> Copy → ${esc(rpTarget.label)}</button>
            <button type="button" class="ailw-btn" id="ailw-qb-delta" title="Copy ONLY new turn + updates for ongoing AI Studio chat"><i class="fa-solid fa-bolt"></i> Delta</button>
            <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-qb-paste"><i class="fa-solid fa-paste"></i> Paste Reply</button>
        </div>
        <div class="ailw-qb-group">
            <button type="button" class="ailw-btn ailw-btn-purple" id="ailw-qb-dossier"><i class="fa-solid fa-wand-magic-sparkles"></i> Dossier</button>
            <button type="button" class="ailw-btn" id="ailw-qb-summary"><i class="fa-solid fa-brain"></i> HUD/Sum ${showBadge ? `<span class="ailw-badge">${unsumm}</span>` : ''}</button>
            <button type="button" class="ailw-btn ailw-btn-amber" id="ailw-qb-world"><i class="fa-solid fa-earth-asia"></i> World</button>
        </div>
    `;
    bar.querySelector('#ailw-qb-copy').addEventListener('click', quickCopyFullAndOpen);
    bar.querySelector('#ailw-qb-delta').addEventListener('click', quickCopyDeltaAndOpen);
    bar.querySelector('#ailw-qb-paste').addEventListener('click', () => openModal('bridge', true));
    bar.querySelector('#ailw-qb-dossier').addEventListener('click', () => openModal('dossier'));
    bar.querySelector('#ailw-qb-summary').addEventListener('click', () => openModal('summary'));
    bar.querySelector('#ailw-qb-world').addEventListener('click', () => openModal('world'));
}

async function quickCopyFullAndOpen() {
    const built = buildAIStudioBridgePrompts(lastCapturedPrompt, getDraftTextareaValue());
    const target = resolveWebAiTarget('rp');
    if (await copyToClipboard(built.fullCombinedPrompt)) {
        markSessionCopied();
        notify(`Copied full prompt (~${built.fullTokens} tok) for ${target.label}!`, 'success');
        if (getSettings().autoOpenAIStudio) openTargetWebAI('rp');
    } else {
        openModal('bridge');
    }
}

async function quickCopyDeltaAndOpen() {
    const built = buildAIStudioBridgePrompts(lastCapturedPrompt, getDraftTextareaValue());
    const target = resolveWebAiTarget('rp');
    if (await copyToClipboard(built.deltaPrompt)) {
        markSessionCopied();
        notify(`Copied Delta Turn (~${built.deltaTokens} tok) for ${target.label}!`, 'success');
        if (getSettings().autoOpenAIStudio) openTargetWebAI('rp');
    } else {
        openModal('bridge');
    }
}

function ensureModal() {
    if (document.getElementById('ailw-modal-backdrop')) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'ailw-modal-backdrop';
    backdrop.innerHTML = `
        <div id="ailw-modal" role="dialog" aria-modal="true">
            <div class="ailw-modal-header">
                <div>
                    <div class="ailw-modal-title">AI Studio &amp; Multi-AI Living World Bridge v2.2</div>
                    <div id="ailw-modal-subtitle" class="ailw-muted"></div>
                </div>
                <button type="button" class="ailw-btn ailw-btn-sm" id="ailw-modal-close"><i class="fa-solid fa-xmark"></i> Close</button>
            </div>
            <div class="ailw-tabs">
                <button type="button" class="ailw-tab" data-tab="bridge">Bridge &amp; Director</button>
                <button type="button" class="ailw-tab" data-tab="dossier">Dossier &amp; Voice</button>
                <button type="button" class="ailw-tab" data-tab="summary">HUD &amp; Summary</button>
                <button type="button" class="ailw-tab" data-tab="world">World &amp; Rumors</button>
                <button type="button" class="ailw-tab" data-tab="interludes">Interludes &amp; News</button>
                <button type="button" class="ailw-tab" data-tab="settings">Coexistence &amp; Sync</button>
            </div>
            <div class="ailw-modal-body" id="ailw-modal-body"></div>
        </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector('#ailw-modal-close').addEventListener('click', closeModal);
    backdrop.querySelectorAll('.ailw-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
            activeTab = btn.dataset.tab;
            renderModalTab();
        });
    });
}

function openModal(tab = 'bridge', focusPaste = false) {
    ensureModal();
    activeTab = tab;
    document.getElementById('ailw-modal-backdrop').classList.add('open');
    renderModalTab(focusPaste);
}

function closeModal() {
    document.getElementById('ailw-modal-backdrop')?.classList.remove('open');
}

function renderModalTab(focusPaste = false) {
    const active = getActiveCharacterInfo();
    const s = getSettings();
    const sub = document.getElementById('ailw-modal-subtitle');
    if (sub) sub.textContent = `${active ? active.name : 'No active chat'} • ${s.world.name} (${s.world.inWorldTime})`;

    document.querySelectorAll('#ailw-modal .ailw-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === activeTab);
    });

    const body = document.getElementById('ailw-modal-body');
    if (!body) return;
    if (activeTab === 'bridge') renderBridgeTab(body, focusPaste);
    else if (activeTab === 'dossier') renderDossierTab(body);
    else if (activeTab === 'summary') renderSummaryTab(body);
    else if (activeTab === 'world') renderWorldTab(body);
    else if (activeTab === 'interludes') renderInterludesTab(body);
    else if (activeTab === 'settings') renderSettingsTab(body);
}

// --- TAB 1: BRIDGE & DIRECTOR ---
function renderBridgeTab(body, focusPaste) {
    const s = getSettings();
    const built = buildAIStudioBridgePrompts(lastCapturedPrompt, getDraftTextareaValue());
    const activeChips = new Set(s.activePacingChips || []);

    body.innerHTML = `
        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>Director's Cut Pacing &amp; One-Turn OOC Steering</h4>
                <span class="ailw-pill">Applies to Next Prompt</span>
            </div>
            <div class="ailw-row" id="ailw-chip-box">
                ${DIRECTOR_PACING_CHIPS.map(
                    (c) => `<span class="ailw-chip ${activeChips.has(c.id) ? 'active' : ''}" data-chip="${esc(c.id)}">${esc(c.label)}</span>`,
                ).join('')}
            </div>
            <input id="ailw-ooc-note" class="ailw-input" value="${esc(s.directorOocNote)}" placeholder="Secret 1-turn OOC steering note (auto-clears after you inject the reply)..." />
        </div>

        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>1. Copy Prompt → Any Web AI (Never Touches Your ST Custom Model)</h4>
                <div class="ailw-row">
                    <span class="ailw-pill">Full ~${built.fullTokens} tok</span>
                    <span class="ailw-pill ailw-pill-ok">Delta ~${built.deltaTokens} tok</span>
                    <span class="ailw-pill ailw-pill-warn">${built.hiddenEventsProtected} secret(s) hidden</span>
                </div>
            </div>
            <div class="ailw-row">
                <label class="ailw-muted">Target Web AI:</label>
                <select id="ailw-rp-target-sel" class="ailw-select grow">
                    ${WEB_AI_TARGETS.map((t) => `<option value="${esc(t.id)}" ${s.targetRp === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
                </select>
            </div>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-primary grow" id="ailw-copy-full-open"><i class="fa-solid fa-paper-plane"></i> Copy Full &amp; Open ${esc(resolveWebAiTarget('rp').label)}</button>
                <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-copy-delta-open" title="Best for ongoing chats — sends ONLY your latest turn & changes"><i class="fa-solid fa-bolt"></i> Copy Delta Turn</button>
                <button type="button" class="ailw-btn" id="ailw-copy-sys">System Only (~${built.systemTokens} tok)</button>
            </div>
            <details>
                <summary class="ailw-muted" style="cursor:pointer">Preview compiled full prompt</summary>
                <textarea class="ailw-textarea mono" rows="6" readonly>${esc(built.fullCombinedPrompt)}</textarea>
            </details>
        </div>

        <div class="ailw-card">
            <h4>2. Paste AI Studio Reply → Inject Into SillyTavern Chat</h4>
            <textarea id="ailw-reply-input" class="ailw-textarea" rows="6" placeholder="Paste Google AI Studio's reply here... (Smart Cleaner removes thinking tags, [1] citations & speaker prefixes)"></textarea>
            <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-include-draft" checked /> <span>Log my current SillyTavern draft message first</span></label>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-emerald grow" id="ailw-inject-reply"><i class="fa-solid fa-check"></i> Clean &amp; Inject Into Chat</button>
                <button type="button" class="ailw-btn" id="ailw-read-clip"><i class="fa-solid fa-clipboard"></i> Read Clipboard</button>
            </div>
        </div>
    `;

    body.querySelectorAll('[data-chip]').forEach((el) => {
        el.addEventListener('click', () => {
            const id = el.dataset.chip;
            const cur = new Set(s.activePacingChips || []);
            if (cur.has(id)) cur.delete(id);
            else cur.add(id);
            s.activePacingChips = Array.from(cur);
            saveSettings();
            refreshExtensionPrompt();
            renderModalTab();
        });
    });

    body.querySelector('#ailw-ooc-note').addEventListener('input', (e) => {
        s.directorOocNote = e.target.value;
        saveSettings();
        refreshExtensionPrompt();
    });

    body.querySelector('#ailw-rp-target-sel').addEventListener('change', (e) => {
        s.targetRp = e.target.value;
        saveSettings();
        renderQuickBar();
        renderModalTab();
    });

    body.querySelector('#ailw-copy-full-open').addEventListener('click', quickCopyFullAndOpen);
    body.querySelector('#ailw-copy-delta-open').addEventListener('click', quickCopyDeltaAndOpen);
    body.querySelector('#ailw-copy-sys').addEventListener('click', async () => {
        const fresh = buildAIStudioBridgePrompts(lastCapturedPrompt, getDraftTextareaValue());
        await copyToClipboard(fresh.systemInstructions);
        notify('Copied System Instructions for AI Studio!', 'success');
    });
    body.querySelector('#ailw-read-clip').addEventListener('click', async () => {
        try {
            body.querySelector('#ailw-reply-input').value = await navigator.clipboard.readText();
        } catch {
            notify('Tap inside the box and paste manually.', 'info');
        }
    });
    body.querySelector('#ailw-inject-reply').addEventListener('click', async () => {
        const ok = await injectReplyIntoSillyTavern(
            body.querySelector('#ailw-reply-input').value,
            body.querySelector('#ailw-include-draft').checked,
        );
        if (ok) closeModal();
    });
    if (focusPaste) setTimeout(() => body.querySelector('#ailw-reply-input')?.focus(), 50);
}

// --- TAB 2: MULTIMODAL DOSSIER, VOICE DNA & DRIFT AUDITOR ---
function renderDossierTab(body) {
    const active = getActiveCharacterInfo();
    const ch = active?.primaryChar;
    const prof = ch ? getCharacterProfile(getCharacterKey(ch), ch.name) : null;

    body.innerHTML = `
        <div class="ailw-card">
            <h4>1. Visual, Video &amp; Live Web Research Dossier Builder</h4>
            <p class="ailw-muted">Upload official artwork, animation clips, or enable Google Search in AI Studio to build a verified profile for <b>${esc(ch?.name || 'your character')}</b>.</p>
            <div class="ailw-row">
                <select id="ailw-res-mode" class="ailw-select grow">
                    <option value="all">All-in-One (Images + Video + Live Web Search)</option>
                    <option value="video">Video / Animation Clip Mannerisms &amp; Voice</option>
                    <option value="image">Official Images / Sprites Visual Breakdown</option>
                    <option value="web">Live Web Search &amp; Canon vs. Fanon Verification</option>
                </select>
                <button type="button" class="ailw-btn ailw-btn-purple" id="ailw-copy-res-prompt"><i class="fa-solid fa-up-right-from-square"></i> Copy &amp; Open AI Studio</button>
            </div>
            <input id="ailw-res-focus" class="ailw-input" placeholder="Optional focus (e.g., analyze her idle animations + check 2026 event canon)" />
            <textarea id="ailw-res-json" class="ailw-textarea mono" rows="4" placeholder="Paste AI Studio's Dossier JSON here..."></textarea>
            <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-merge-card" /> <span>Also append verified traits &amp; dialogue directly into SillyTavern's Character Card</span></label>
            <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-dossier">Import &amp; Live-Update ${esc(ch?.name || 'Character')}</button>
        </div>

        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>2. Voice DNA Extractor (~80-Token Speech Fingerprint)</h4>
                ${prof?.voiceDna?.cadence ? '<span class="ailw-pill ailw-pill-ok">Pinned ✓</span>' : ''}
            </div>
            <textarea id="ailw-voice-sample" class="ailw-textarea" rows="2" placeholder="Optional: paste canon dialogue quotes/script (or leave blank to analyze a clip in AI Studio)"></textarea>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-primary grow" id="ailw-copy-voice">Copy Voice DNA Prompt → AI Studio</button>
                <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-voice">Import Voice DNA JSON</button>
            </div>
            <textarea id="ailw-voice-json" class="ailw-textarea mono" rows="3" placeholder="Paste AI Studio's Voice DNA JSON here..."></textarea>
            ${
                prof?.voiceDna?.cadence
                    ? `<div class="ailw-list-item"><div><b>Cadence:</b> ${esc(prof.voiceDna.cadence)}</div><div><b>Tics:</b> ${esc(prof.voiceDna.verbalTics)} | <b>Avoid:</b> ${esc(prof.voiceDna.avoidPhrases)}</div></div>`
                    : ''
            }
        </div>

        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>3. Canon Accuracy &amp; OOC Drift Auditor</h4>
                ${prof?.voiceDna?.lastAuditScore !== null && prof?.voiceDna?.lastAuditScore !== undefined ? `<span class="ailw-pill">Last Score: ${prof.voiceDna.lastAuditScore}/100</span>` : ''}
            </div>
            <p class="ailw-muted">Audits the last 5 character replies against canon and generates a 1-line corrective calibration note injected automatically into the next turn.</p>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-amber grow" id="ailw-copy-audit">Copy Drift Audit Prompt → AI Studio</button>
                <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-audit">Apply Audit &amp; Calibrate</button>
            </div>
            <textarea id="ailw-audit-json" class="ailw-textarea mono" rows="3" placeholder="Paste AI Studio's Drift Audit JSON here..."></textarea>
            ${prof?.voiceDna?.calibrationNote ? `<div class="ailw-list-item" style="border-color:#38bdf8"><b>Active Calibration Note:</b> ${esc(prof.voiceDna.calibrationNote)}</div>` : ''}
        </div>
    `;

    body.querySelector('#ailw-copy-res-prompt').addEventListener('click', async () => {
        await copyToClipboard(buildResearchDossierPrompt(body.querySelector('#ailw-res-mode').value, body.querySelector('#ailw-res-focus').value));
        notify('Copied Dossier prompt! Drop media or enable Search in your target Web AI.', 'success');
        openTargetWebAI('media');
    });
    body.querySelector('#ailw-apply-dossier').addEventListener('click', async () => {
        if (await applyDossierJson(body.querySelector('#ailw-res-json').value, body.querySelector('#ailw-merge-card').checked)) {
            renderModalTab();
        }
    });
    body.querySelector('#ailw-copy-voice').addEventListener('click', async () => {
        await copyToClipboard(buildVoiceDnaPrompt(body.querySelector('#ailw-voice-sample').value));
        notify(`Copied Voice DNA prompt → ${resolveWebAiTarget('media').label}!`, 'success');
        openTargetWebAI('media');
    });
    body.querySelector('#ailw-apply-voice').addEventListener('click', () => {
        if (applyVoiceDnaJson(body.querySelector('#ailw-voice-json').value)) renderModalTab();
    });
    body.querySelector('#ailw-copy-audit').addEventListener('click', async () => {
        await copyToClipboard(buildDriftAuditPrompt(5));
        notify(`Copied Canon Drift Audit prompt → ${resolveWebAiTarget('utility').label}!`, 'success');
        openTargetWebAI('utility');
    });
    body.querySelector('#ailw-apply-audit').addEventListener('click', () => {
        if (applyDriftAuditJson(body.querySelector('#ailw-audit-json').value)) renderModalTab();
    });
}

// --- TAB 3: LIVE SCENE HUD & AUTO-SUMMARIZER ---
function renderSummaryTab(body) {
    const s = getSettings();
    const h = s.world.hud;
    const unsumm = getUnsummarizedCount();
    const hasOptApi = s.optionalApiProvider !== 'none' && Boolean((s.optionalApiKey || '').trim());

    body.innerHTML = `
        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>Live Scene HUD &amp; Plot Threads</h4>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-hud-bar-toggle" ${s.showSceneHudBar ? 'checked' : ''} /> <span>Show HUD Bar Above Chat</span></label>
            </div>
            <div class="ailw-grid-2">
                <input id="ailw-hud-loc" class="ailw-input" value="${esc(h.location)}" placeholder="Current Location" />
                <input id="ailw-hud-weather" class="ailw-input" value="${esc(h.weather)}" placeholder="Weather / Atmosphere" />
                <input id="ailw-hud-mood" class="ailw-input" value="${esc(h.characterMood)}" placeholder="Character Emotional State" />
                <input id="ailw-hud-cond" class="ailw-input" value="${esc(h.characterCondition)}" placeholder="Physical Condition / Gear" />
            </div>
            <div class="ailw-row">
                <label class="ailw-muted">Tension (1–10):</label>
                <input id="ailw-hud-tension" type="range" min="1" max="10" value="${h.tension}" style="flex:1" />
                <span id="ailw-hud-tension-val" class="ailw-pill">${h.tension}/10</span>
                <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-save-hud">Save HUD</button>
            </div>
            <div class="ailw-row">
                <input id="ailw-thread-in" class="ailw-input grow" placeholder="Add active plot thread / quest / mystery..." />
                <button type="button" class="ailw-btn" id="ailw-add-thread">Add Thread</button>
            </div>
            <div class="ailw-row">
                ${(h.activeThreads || [])
                    .map((t, i) => `<span class="ailw-pill">${esc(t)} <b style="cursor:pointer;margin-left:4px" data-del-thread="${i}">×</b></span>`)
                    .join('')}
            </div>
        </div>

        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>Auto-Summarize, Memory &amp; Continuity Extractor</h4>
                <span class="ailw-pill ailw-pill-warn">${unsumm} unsummarized msg(s)</span>
            </div>
            <div class="ailw-row">
                <input id="ailw-summ-count" type="number" min="2" max="60" value="${Math.max(8, Math.min(30, unsumm || 12))}" class="ailw-input" style="width:76px" />
                <button type="button" class="ailw-btn ailw-btn-primary grow" id="ailw-copy-summ"><i class="fa-solid fa-copy"></i> Copy Summarize Prompt → AI Studio</button>
                ${hasOptApi ? `<button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-run-summ-api"><i class="fa-solid fa-bolt"></i> Auto-Run</button>` : ''}
            </div>
            <textarea id="ailw-summ-json" class="ailw-textarea mono" rows="4" placeholder="Paste AI Studio's summary JSON here..."></textarea>
            <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-summ">Apply Summary, HUD, Memories &amp; Events</button>
            <div id="ailw-summ-warnings"></div>
            <textarea id="ailw-rolling-edit" class="ailw-textarea" rows="3" placeholder="Current rolling story summary...">${esc(s.world.rollingSummary)}</textarea>
            <button type="button" class="ailw-btn" id="ailw-save-rolling">Save Manual Summary Edit</button>
        </div>
    `;

    body.querySelector('#ailw-hud-tension').addEventListener('input', (e) => {
        body.querySelector('#ailw-hud-tension-val').textContent = `${e.target.value}/10`;
    });
    body.querySelector('#ailw-hud-bar-toggle').addEventListener('change', (e) => {
        s.showSceneHudBar = e.target.checked;
        saveSettings();
        renderHudStrip();
    });
    body.querySelector('#ailw-save-hud').addEventListener('click', () => {
        h.location = body.querySelector('#ailw-hud-loc').value.trim() || 'Unspecified';
        h.weather = body.querySelector('#ailw-hud-weather').value.trim() || 'Clear';
        h.characterMood = body.querySelector('#ailw-hud-mood').value.trim();
        h.characterCondition = body.querySelector('#ailw-hud-cond').value.trim();
        h.tension = Number(body.querySelector('#ailw-hud-tension').value) || 3;
        saveSettings();
        renderHudStrip();
        refreshExtensionPrompt();
        notify('Scene HUD updated!', 'success');
    });
    body.querySelector('#ailw-add-thread').addEventListener('click', () => {
        const val = body.querySelector('#ailw-thread-in').value.trim();
        if (!val) return;
        h.activeThreads.push(val);
        saveSettings();
        refreshExtensionPrompt();
        renderModalTab();
    });
    body.querySelectorAll('[data-del-thread]').forEach((el) => {
        el.addEventListener('click', () => {
            h.activeThreads.splice(Number(el.dataset.delThread), 1);
            saveSettings();
            refreshExtensionPrompt();
            renderModalTab();
        });
    });

    body.querySelector('#ailw-copy-summ').addEventListener('click', async () => {
        const p = buildSummarizePrompt(Number(body.querySelector('#ailw-summ-count').value) || 12);
        await copyToClipboard(p.combined);
        notify(`Copied summarize prompt (${p.messageCount} msgs) → ${resolveWebAiTarget('utility').label}!`, 'success');
        openTargetWebAI('utility');
    });
    if (hasOptApi) {
        body.querySelector('#ailw-run-summ-api').addEventListener('click', async () => {
            try {
                const p = buildSummarizePrompt(Number(body.querySelector('#ailw-summ-count').value) || 12);
                const raw = await callOptionalFreeApi(p.systemPrompt, p.userPrompt);
                if (applySummaryJson(raw)) renderModalTab();
            } catch (err) {
                notify(err.message, 'error');
            }
        });
    }
    body.querySelector('#ailw-apply-summ').addEventListener('click', () => {
        const res = applySummaryJson(body.querySelector('#ailw-summ-json').value);
        if (res?.warnings?.length) {
            body.querySelector('#ailw-summ-warnings').innerHTML = `<div class="ailw-list-item" style="border-color:#f59e0b;color:#fcd34d"><b>Continuity Warnings:</b> ${esc(res.warnings.join(' | '))}</div>`;
        } else if (res) renderModalTab();
    });
    body.querySelector('#ailw-save-rolling').addEventListener('click', () => {
        s.world.rollingSummary = body.querySelector('#ailw-rolling-edit').value.trim();
        saveSettings();
        refreshExtensionPrompt();
        notify('Saved summary!', 'success');
    });
}

// --- TAB 4: KNOWLEDGE BOUNDARIES, RUMOR MILL & LIVING WORLD ---
function renderWorldTab(body) {
    const s = getSettings();
    const active = getActiveCharacterInfo();
    const ch = active?.primaryChar;
    const key = ch ? getCharacterKey(ch) : null;
    const profile = key ? getCharacterProfile(key, ch.name) : null;
    const kb = key ? filterEventsForCharacter(key, ch.name) : { visible: [], hidden: [] };
    const rumorKb = key ? filterRumorsForCharacter(key, ch.name) : { known: [], unknown: [] };
    const hasOptApi = s.optionalApiProvider !== 'none' && Boolean((s.optionalApiKey || '').trim());

    body.innerHTML = `
        <div class="ailw-card">
            <h4>World Clock &amp; Factions</h4>
            <div class="ailw-row">
                <input id="ailw-w-name" class="ailw-input grow" value="${esc(s.world.name)}" placeholder="World Name" />
                <input id="ailw-w-time" class="ailw-input grow" value="${esc(s.world.inWorldTime)}" placeholder="In-World Time" />
                <button type="button" class="ailw-btn" id="ailw-save-w">Save</button>
            </div>
            <div class="ailw-row">
                <input id="ailw-fac-name" class="ailw-input" style="width:150px" placeholder="Faction name" />
                <input id="ailw-fac-goals" class="ailw-input grow" placeholder="Independent faction agenda / goals" />
                <button type="button" class="ailw-btn" id="ailw-add-fac">Add Faction</button>
            </div>
            <div class="ailw-row">${(s.world.factions || []).map((f) => `<span class="ailw-pill">${esc(f.name)}: ${esc(f.goals.slice(0, 45))}</span>`).join('')}</div>
        </div>

        ${
            profile
                ? `
        <div class="ailw-card">
            <div class="ailw-row" style="justify-content:space-between">
                <h4>Strict Knowledge Boundary: ${esc(ch.name)}</h4>
                <span class="ailw-pill ailw-pill-warn">${kb.hidden.length} secret event(s) protected</span>
            </div>
            <div class="ailw-row">
                <label class="ailw-muted">Canon / Fanon Blend:</label>
                <select id="ailw-kb-cfmode" class="ailw-select grow">
                    ${CANON_FANON_MODES.map((m) => `<option value="${esc(m.id)}" ${(profile.canonFanonMode || 'balanced') === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
                </select>
            </div>
            <input id="ailw-kb-mot" class="ailw-input" value="${esc(profile.motivations)}" placeholder="Character's independent motivations" />
            <textarea id="ailw-kb-excl" class="ailw-textarea" rows="2" placeholder="STRICT Knowledge Exclusions (what ${esc(ch.name)} MUST NOT know)">${esc(profile.knowledgeExclusions)}</textarea>
            <textarea id="ailw-kb-fanon" class="ailw-textarea" rows="2" placeholder="Optional notes: favorite fanon traits to keep, or flanderization to avoid">${esc(profile.canonVsFanon || '')}</textarea>
            <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-save-kb">Save Knowledge Boundary &amp; Blend</button>
        </div>`
                : ''
        }

        <div class="ailw-card">
            <h4>🕵️ Rumor Mill &amp; Information Propagation (${s.world.rumors.length})</h4>
            <p class="ailw-muted">Spread verified intel, distorted rumors, or deliberate disinformation to specific characters — creating realistic imperfect knowledge.</p>
            <div class="ailw-row">
                <input id="ailw-rum-title" class="ailw-input" style="width:160px" placeholder="Rumor headline" />
                <select id="ailw-rum-truth" class="ailw-select" style="width:155px">
                    <option value="distorted_rumor">Distorted Rumor</option>
                    <option value="verified_fact">Verified Intel</option>
                    <option value="disinformation">Disinformation / Lie</option>
                </select>
                <input id="ailw-rum-who" class="ailw-input grow" placeholder="Known by (names or 'public')" value="${esc(ch?.name || 'public')}" />
            </div>
            <div class="ailw-row">
                <input id="ailw-rum-claim" class="ailw-input grow" placeholder="What is being whispered?" />
                <button type="button" class="ailw-btn ailw-btn-purple" id="ailw-add-rumor">Plant Rumor</button>
            </div>
            <div style="display:flex;flex-direction:column;gap:5px">
                ${(s.world.rumors || [])
                    .slice(-6)
                    .reverse()
                    .map((r) => {
                        const notYetHeard = key && rumorKb.unknown.some((u) => u.id === r.id);
                        return `<div class="ailw-list-item">
                            <div class="ailw-row" style="justify-content:space-between">
                                <b>${esc(r.title)}</b>
                                <div class="ailw-row">
                                    <span class="ailw-pill ${r.truthLevel === 'disinformation' ? 'ailw-pill-danger' : 'ailw-pill-warn'}">${esc(r.truthLevel)}</span>
                                    ${notYetHeard ? `<button type="button" class="ailw-btn ailw-btn-sm" data-spread-rumor="${esc(r.id)}">Let ${esc(ch.name)} Hear This</button>` : ''}
                                </div>
                            </div>
                            <div>"${esc(r.claim)}"</div>
                        </div>`;
                    })
                    .join('')}
            </div>
        </div>

        <div class="ailw-card">
            <h4>Living World Director Tick &amp; Event Ledger (${s.world.events.length})</h4>
            <div class="ailw-row">
                <input id="ailw-tick-time" class="ailw-input" style="width:110px" value="6 hours" />
                <input id="ailw-tick-hint" class="ailw-input grow" placeholder="Optional off-screen focus hint" />
                <button type="button" class="ailw-btn ailw-btn-amber" id="ailw-copy-tick">Copy World Tick → AI Studio</button>
                ${hasOptApi ? `<button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-run-tick-api">Auto-Run</button>` : ''}
            </div>
            <textarea id="ailw-tick-json" class="ailw-textarea mono" rows="3" placeholder="Paste AI Studio's World Director JSON here..."></textarea>
            <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-tick">Apply Off-Screen Events &amp; Rumors</button>
            <div style="display:flex;flex-direction:column;gap:5px">
                ${(s.world.events || [])
                    .slice(-10)
                    .reverse()
                    .map((ev) => {
                        const hidden = key && kb.hidden.some((h) => h.id === ev.id);
                        return `<div class="ailw-list-item">
                            <div class="ailw-row" style="justify-content:space-between">
                                <b>${esc(ev.title)}</b>
                                <div class="ailw-row">
                                    <span class="ailw-pill ${ev.visibility === 'public' ? 'ailw-pill-ok' : 'ailw-pill-warn'}">${esc(ev.visibility)}</span>
                                    ${hidden ? `<button type="button" class="ailw-btn ailw-btn-sm" data-reveal-ev="${esc(ev.id)}">Reveal to ${esc(ch.name)}</button>` : ''}
                                </div>
                            </div>
                            <div>${esc(ev.description)}</div>
                        </div>`;
                    })
                    .join('')}
            </div>
        </div>
    `;

    body.querySelector('#ailw-save-w').addEventListener('click', () => {
        s.world.name = body.querySelector('#ailw-w-name').value.trim() || 'My Living World';
        s.world.inWorldTime = body.querySelector('#ailw-w-time').value.trim() || 'Day 1';
        saveSettings();
        renderHudStrip();
        refreshExtensionPrompt();
        notify('Saved world clock!', 'success');
    });
    body.querySelector('#ailw-add-fac').addEventListener('click', () => {
        const name = body.querySelector('#ailw-fac-name').value.trim();
        const goals = body.querySelector('#ailw-fac-goals').value.trim();
        if (!name) return;
        s.world.factions.push({ id: makeId('fac'), name, goals, status: 'Active' });
        saveSettings();
        renderModalTab();
    });
    if (profile) {
        body.querySelector('#ailw-save-kb').addEventListener('click', () => {
            profile.canonFanonMode = body.querySelector('#ailw-kb-cfmode').value;
            profile.motivations = body.querySelector('#ailw-kb-mot').value.trim();
            profile.knowledgeExclusions = body.querySelector('#ailw-kb-excl').value.trim();
            profile.canonVsFanon = body.querySelector('#ailw-kb-fanon').value.trim();
            saveSettings();
            refreshExtensionPrompt();
            notify(`Saved boundary & Canon/Fanon blend for ${ch.name}!`, 'success');
        });
    }
    body.querySelector('#ailw-add-rumor').addEventListener('click', () => {
        const title = body.querySelector('#ailw-rum-title').value.trim();
        const claim = body.querySelector('#ailw-rum-claim').value.trim();
        if (!title || !claim) return notify('Enter a rumor headline and claim.', 'warning');
        const knownBy = body
            .querySelector('#ailw-rum-who')
            .value.split(',')
            .map((x) => x.trim())
            .filter(Boolean);
        s.world.rumors.push({
            id: makeId('rum'),
            time: s.world.inWorldTime,
            title,
            claim,
            truthLevel: body.querySelector('#ailw-rum-truth').value,
            spreadBy: 'rumor mill',
            knownBy: knownBy.length ? knownBy : ['public'],
        });
        saveSettings();
        refreshExtensionPrompt();
        renderModalTab();
    });
    body.querySelectorAll('[data-spread-rumor]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const r = s.world.rumors.find((x) => x.id === btn.dataset.spreadRumor);
            if (r && key) {
                r.knownBy = Array.from(new Set([...(r.knownBy || []), key]));
                saveSettings();
                refreshExtensionPrompt();
                renderModalTab();
                notify(`${ch.name} heard the rumor "${r.title}"!`, 'info');
            }
        });
    });
    body.querySelector('#ailw-copy-tick').addEventListener('click', async () => {
        const p = buildWorldTickPrompt(body.querySelector('#ailw-tick-time').value, body.querySelector('#ailw-tick-hint').value);
        await copyToClipboard(p.combined);
        notify(`Copied World Director tick prompt → ${resolveWebAiTarget('utility').label}!`, 'success');
        openTargetWebAI('utility');
    });
    if (hasOptApi) {
        body.querySelector('#ailw-run-tick-api').addEventListener('click', async () => {
            try {
                const p = buildWorldTickPrompt(body.querySelector('#ailw-tick-time').value, body.querySelector('#ailw-tick-hint').value);
                if (applyWorldTickJson(await callOptionalFreeApi(p.systemPrompt, p.userPrompt))) renderModalTab();
            } catch (err) {
                notify(err.message, 'error');
            }
        });
    }
    body.querySelector('#ailw-apply-tick').addEventListener('click', () => {
        if (applyWorldTickJson(body.querySelector('#ailw-tick-json').value)) renderModalTab();
    });
    body.querySelectorAll('[data-reveal-ev]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const ev = s.world.events.find((x) => x.id === btn.dataset.revealEv);
            if (ev && key) {
                ev.knownBy = Array.from(new Set([...(ev.knownBy || []), key]));
                saveSettings();
                refreshExtensionPrompt();
                renderModalTab();
                notify(`${ch.name} now knows "${ev.title}"!`, 'info');
            }
        });
    });
}

// --- TAB 5: OFF-SCREEN INTERLUDES, LIVE NEWS & ST LOREBOOK EXPORT ---
function renderInterludesTab(body) {
    const s = getSettings();
    body.innerHTML = `
        <div class="ailw-card">
            <h4>🎬 Off-Screen Anime Cut-Away Interludes (Multi-POV Reader Archive)</h4>
            <p class="ailw-muted">Watch what NPCs are scheming or discussing behind your back! Stored strictly outside the protagonist's knowledge boundary for dramatic irony.</p>
            <div class="ailw-row">
                <input id="ailw-int-who" class="ailw-input grow" placeholder="NPC Participants (comma-separated, e.g., Shiroko, Hoshino)" />
                <button type="button" class="ailw-btn ailw-btn-purple" id="ailw-copy-int">Copy Interlude Prompt → AI Studio</button>
            </div>
            <input id="ailw-int-premise" class="ailw-input" placeholder="Optional spark/premise (e.g., arguing privately over missing funds)" />
            <textarea id="ailw-int-json" class="ailw-textarea mono" rows="3" placeholder="Paste AI Studio's Interlude JSON here..."></textarea>
            <button type="button" class="ailw-btn ailw-btn-emerald" id="ailw-apply-int">Save Cut-Away Interlude</button>
            <div style="display:flex;flex-direction:column;gap:6px">
                ${(s.world.interludes || [])
                    .slice(-5)
                    .reverse()
                    .map(
                        (it) => `<div class="ailw-list-item">
                            <div class="ailw-row" style="justify-content:space-between"><b>${esc(it.title)}</b><span class="ailw-pill ailw-pill-warn">${esc((it.participants || []).join(', '))}</span></div>
                            <div style="white-space:pre-wrap">${esc(it.sceneText)}</div>
                        </div>`,
                    )
                    .join('')}
            </div>
        </div>

        <div class="ailw-card">
            <h4>🌐 Live Web / Geopolitics / Fandom News Briefing</h4>
            <div class="ailw-row">
                <input id="ailw-news-topic" class="ailw-input grow" placeholder="Real-world news, tech update, or latest fandom chapter/event..." />
                <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-copy-news">Copy Search Prompt → AI Studio</button>
            </div>
            <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-news-broadcast" checked /> <span>Also generate an in-world radio/newspaper broadcast snippet</span></label>
            <textarea id="ailw-news-json" class="ailw-textarea mono" rows="3" placeholder="Paste AI Studio's News Briefing JSON here..."></textarea>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-emerald grow" id="ailw-apply-news">Save to Lorebook &amp; World Broadcast</button>
                <button type="button" class="ailw-btn" id="ailw-export-st-lore"><i class="fa-solid fa-book"></i> Export as ST World Info (.json)</button>
            </div>
            <div class="ailw-muted">Stored Lorebook Entries: ${(s.world.loreEntries || []).length}</div>
        </div>
    `;

    body.querySelector('#ailw-copy-int').addEventListener('click', async () => {
        const who = body.querySelector('#ailw-int-who').value.trim();
        if (!who) return notify('Enter at least 1-2 NPC names.', 'warning');
        await copyToClipboard(buildInterludePrompt(who, body.querySelector('#ailw-int-premise').value));
        notify(`Copied Off-Screen Interlude prompt → ${resolveWebAiTarget('rp').label}!`, 'success');
        openTargetWebAI('rp');
    });
    body.querySelector('#ailw-apply-int').addEventListener('click', () => {
        if (applyInterludeJson(body.querySelector('#ailw-int-json').value)) renderModalTab();
    });
    body.querySelector('#ailw-copy-news').addEventListener('click', async () => {
        const topic = body.querySelector('#ailw-news-topic').value.trim();
        if (!topic) return notify('Enter a topic to research.', 'warning');
        await copyToClipboard(buildNewsBriefingPrompt(topic, body.querySelector('#ailw-news-broadcast').checked));
        notify(`Copied News Briefing prompt → ${resolveWebAiTarget('research').label}!`, 'success');
        openTargetWebAI('research');
    });
    body.querySelector('#ailw-apply-news').addEventListener('click', () => {
        if (applyNewsBriefingJson(body.querySelector('#ailw-news-json').value)) renderModalTab();
    });
    body.querySelector('#ailw-export-st-lore').addEventListener('click', () => {
        const stBook = buildSTWorldInfoExport();
        const blob = new Blob([JSON.stringify(stBook, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sillytavern_worldinfo_${s.world.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`;
        a.click();
        notify('Exported SillyTavern-native World Info JSON!', 'success');
    });
}

// --- TAB 6: COEXISTENCE, SLASH COMMANDS & SYNC ---
function renderSettingsTab(body) {
    const s = getSettings();
    body.innerHTML = `
        <div class="ailw-card">
            <h4>🛡️ Extension Coexistence &amp; Zero-Conflict Controls</h4>
            <p class="ailw-muted">Disable any section already handled by another SillyTavern extension (like built-in Summary, Vector Storage, or Trackers) so nothing ever duplicates or clashes.</p>
            <div class="ailw-row">
                <label class="ailw-muted">Quick Bar UI Mode:</label>
                <select id="ailw-s-qbmode" class="ailw-select grow">
                    <option value="mini" ${s.quickBarMode === 'mini' ? 'selected' : ''}>Mini Pill (Recommended — zero clutter with Quick Replies)</option>
                    <option value="full" ${s.quickBarMode === 'full' ? 'selected' : ''}>Full Quick Bar (All 6 buttons above chat)</option>
                    <option value="drawer_only" ${s.quickBarMode === 'drawer_only' ? 'selected' : ''}>Drawer &amp; Slash Commands Only (Zero chat UI footprint)</option>
                </select>
            </div>
            <div class="ailw-grid-2">
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-inj" ${s.autoInjectToST ? 'checked' : ''} /> <span>Master Prompt Injection</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-sum" ${s.injectSummary ? 'checked' : ''} /> <span>Inject Rolling Summary</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-dos" ${s.injectDossier ? 'checked' : ''} /> <span>Inject Visual Dossiers</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-dna" ${s.injectVoiceDna ? 'checked' : ''} /> <span>Inject Voice DNA &amp; Calibration</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-kb" ${s.injectBoundaries ? 'checked' : ''} /> <span>Inject Knowledge Boundaries</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-ev" ${s.injectEvents ? 'checked' : ''} /> <span>Inject Known World Events</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-rum" ${s.injectRumors ? 'checked' : ''} /> <span>Inject Rumor Mill</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-hud" ${s.injectHud ? 'checked' : ''} /> <span>Inject Scene HUD</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-lore" ${s.injectLore ? 'checked' : ''} /> <span>Inject Extension Lorebook</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-emit" ${s.emitMessageReceivedOnInject ? 'checked' : ''} /> <span>Trigger Expressions/TTS on Paste</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-clean" ${s.smartCleanReply ? 'checked' : ''} /> <span>Smart-Clean AI Studio Replies</span></label>
                <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-c-hudf" ${s.requestHudFooter ? 'checked' : ''} /> <span>Ask AI Studio for Auto-HUD Footer</span></label>
            </div>
            <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-s-autocopy" ${s.autoCopyOnGenerate ? 'checked' : ''} /> <span>Auto-copy exact SillyTavern prompt to clipboard whenever I press Generate</span></label>
            <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-s-autoopen" ${s.autoOpenAIStudio ? 'checked' : ''} /> <span>Auto-open/focus Google AI Studio tab when copying prompts</span></label>
            <div class="ailw-row">
                <label class="ailw-muted">AI Studio URL:</label>
                <input id="ailw-s-url" class="ailw-input grow" value="${esc(s.aiStudioUrl)}" />
            </div>
            <div class="ailw-muted"><b>Slash Commands (for Quick Replies):</b> <code>/ailw-copy</code>, <code>/ailw-delta</code>, <code>/ailw-paste</code>, <code>/ailw-dossier</code>, <code>/ailw-summary</code>, <code>/ailw-world</code></div>
        </div>

        <div class="ailw-card">
            <h4>🌐 Per-Task Web AI Targets (Mix Any Free AI Web Chats)</h4>
            <p class="ailw-muted">Pick your favorite Web AI per task (e.g., Google AI Studio for video/images, Perplexity for news, Claude/DeepSeek/ChatGPT for RP). Each opens in its own reusable tab and never disturbs SillyTavern's Custom Model.</p>
            <div class="ailw-grid-2">
                <div><label class="ailw-muted">RP Turns &amp; Interludes</label><select id="ailw-t-rp" class="ailw-select">${WEB_AI_TARGETS.map((t) => `<option value="${esc(t.id)}" ${s.targetRp === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
                <div><label class="ailw-muted">Images / Video / Voice DNA</label><select id="ailw-t-media" class="ailw-select">${WEB_AI_TARGETS.map((t) => `<option value="${esc(t.id)}" ${s.targetMedia === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
                <div><label class="ailw-muted">Live News &amp; Web Search</label><select id="ailw-t-res" class="ailw-select">${WEB_AI_TARGETS.map((t) => `<option value="${esc(t.id)}" ${s.targetResearch === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
                <div><label class="ailw-muted">Summary, Audits &amp; World Ticks</label><select id="ailw-t-util" class="ailw-select">${WEB_AI_TARGETS.map((t) => `<option value="${esc(t.id)}" ${s.targetUtility === t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
            </div>
            <div class="ailw-row">
                <label class="ailw-muted">Custom Web AI URL:</label>
                <input id="ailw-s-customurl" class="ailw-input grow" value="${esc(s.customWebAiUrl)}" placeholder="https://..." />
            </div>
        </div>

        <div class="ailw-card">
            <h4>Optional 1-Click Utility API (Separate From SillyTavern's Custom Model)</h4>
            <p class="ailw-muted">Leave "None" for 100% \$0 Web AI copy/paste, or add a separate free endpoint (Gemini / Groq / OpenRouter / Ollama) ONLY for background summaries &amp; world ticks.</p>
            <div class="ailw-row">
                <select id="ailw-s-prov" class="ailw-select" style="width:190px">
                    <option value="none" ${s.optionalApiProvider === 'none' ? 'selected' : ''}>None ($0 Web AI UI)</option>
                    <option value="gemini" ${s.optionalApiProvider === 'gemini' ? 'selected' : ''}>Gemini Free Tier API</option>
                    <option value="groq" ${s.optionalApiProvider === 'groq' ? 'selected' : ''}>Groq Free Tier API</option>
                    <option value="openai_compat" ${s.optionalApiProvider === 'openai_compat' ? 'selected' : ''}>Custom OpenAI-Compatible</option>
                </select>
                <input id="ailw-s-model" class="ailw-input grow" value="${esc(s.optionalApiModel)}" placeholder="Model ID (blank = default)" />
            </div>
            <input id="ailw-s-baseurl" class="ailw-input" value="${esc(s.optionalApiBaseUrl || '')}" placeholder="Custom Base URL (only for Custom OpenAI-Compatible, e.g. https://openrouter.ai/api/v1)" />
            <input id="ailw-s-key" type="password" class="ailw-input" value="${esc(s.optionalApiKey)}" placeholder="Optional Free API Key" />
            <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-s-save">Save All Settings</button>
        </div>

        <div class="ailw-card">
            <h4>Phone ↔ Laptop World Sync (.json)</h4>
            <div class="ailw-row">
                <button type="button" class="ailw-btn ailw-btn-emerald grow" id="ailw-export-json"><i class="fa-solid fa-download"></i> Export Backup (.json)</button>
                <label class="ailw-btn grow" style="justify-content:center">
                    <i class="fa-solid fa-upload"></i> Import Backup (.json)
                    <input type="file" id="ailw-import-json" accept=".json" style="display:none" />
                </label>
            </div>
        </div>
    `;

    body.querySelector('#ailw-s-save').addEventListener('click', () => {
        s.quickBarMode = body.querySelector('#ailw-s-qbmode').value;
        s.autoInjectToST = body.querySelector('#ailw-c-inj').checked;
        s.injectSummary = body.querySelector('#ailw-c-sum').checked;
        s.injectDossier = body.querySelector('#ailw-c-dos').checked;
        s.injectVoiceDna = body.querySelector('#ailw-c-dna').checked;
        s.injectBoundaries = body.querySelector('#ailw-c-kb').checked;
        s.injectEvents = body.querySelector('#ailw-c-ev').checked;
        s.injectRumors = body.querySelector('#ailw-c-rum').checked;
        s.injectHud = body.querySelector('#ailw-c-hud').checked;
        s.injectLore = body.querySelector('#ailw-c-lore').checked;
        s.emitMessageReceivedOnInject = body.querySelector('#ailw-c-emit').checked;
        s.smartCleanReply = body.querySelector('#ailw-c-clean').checked;
        s.requestHudFooter = body.querySelector('#ailw-c-hudf').checked;
        s.autoCopyOnGenerate = body.querySelector('#ailw-s-autocopy').checked;
        s.autoOpenAIStudio = body.querySelector('#ailw-s-autoopen').checked;
        s.aiStudioUrl = body.querySelector('#ailw-s-url').value.trim() || 'https://aistudio.google.com/prompts/new_chat';
        s.targetRp = body.querySelector('#ailw-t-rp').value;
        s.targetMedia = body.querySelector('#ailw-t-media').value;
        s.targetResearch = body.querySelector('#ailw-t-res').value;
        s.targetUtility = body.querySelector('#ailw-t-util').value;
        s.customWebAiUrl = body.querySelector('#ailw-s-customurl').value.trim();
        s.optionalApiProvider = body.querySelector('#ailw-s-prov').value;
        s.optionalApiBaseUrl = body.querySelector('#ailw-s-baseurl').value.trim();
        s.optionalApiModel = body.querySelector('#ailw-s-model').value.trim();
        s.optionalApiKey = body.querySelector('#ailw-s-key').value.trim();
        saveSettings();
        renderQuickBar();
        renderHudStrip();
        refreshExtensionPrompt();
        notify('Saved all coexistence & bridge settings!', 'success');
    });

    body.querySelector('#ailw-export-json').addEventListener('click', () => {
        const blob = new Blob(
            [JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), world: s.world, characters: s.characters }, null, 2)],
            { type: 'application/json' },
        );
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `aistudio_living_world_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        notify('Exported full world backup!', 'success');
    });

    body.querySelector('#ailw-import-json').addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
            const data = JSON.parse(await f.text());
            if (data.world) s.world = { ...s.world, ...data.world };
            if (data.characters) s.characters = { ...s.characters, ...data.characters };
            saveSettings();
            refreshExtensionPrompt();
            renderHudStrip();
            notify('Imported world backup!', 'success');
            renderModalTab();
        } catch (err) {
            notify(`Import failed: ${err.message}`, 'error');
        }
    });
}

function mountSettingsDrawer() {
    if (document.getElementById('ailw-drawer-root')) return;
    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container) return;

    const s = getSettings();
    const wrapper = document.createElement('div');
    wrapper.id = 'ailw-drawer-root';
    wrapper.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>AI Studio Living World Bridge</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="ailw-drawer-box">
                    <label class="ailw-checkbox-row"><input type="checkbox" id="ailw-d-enabled" ${s.enabled ? 'checked' : ''} /> <span>Enable Extension</span></label>
                    <button type="button" class="ailw-btn ailw-btn-primary" id="ailw-d-bridge"><i class="fa-solid fa-paper-plane"></i> Prompt, Director &amp; Reply Bridge</button>
                    <button type="button" class="ailw-btn ailw-btn-purple" id="ailw-d-dossier"><i class="fa-solid fa-wand-magic-sparkles"></i> Dossier, Voice DNA &amp; Drift Audit</button>
                    <button type="button" class="ailw-btn" id="ailw-d-summary"><i class="fa-solid fa-brain"></i> Scene HUD &amp; Auto-Summarizer</button>
                    <button type="button" class="ailw-btn ailw-btn-amber" id="ailw-d-world"><i class="fa-solid fa-earth-asia"></i> Knowledge Boundaries &amp; Rumor Mill</button>
                    <button type="button" class="ailw-btn" id="ailw-d-interludes"><i class="fa-solid fa-film"></i> Off-Screen Interludes &amp; Live News</button>
                    <button type="button" class="ailw-btn" id="ailw-d-settings"><i class="fa-solid fa-sliders"></i> Coexistence &amp; Phone/Laptop Sync</button>
                </div>
            </div>
        </div>
    `;
    container.appendChild(wrapper);

    wrapper.querySelector('#ailw-d-enabled').addEventListener('change', (e) => {
        getSettings().enabled = e.target.checked;
        saveSettings();
        renderQuickBar();
        renderHudStrip();
        refreshExtensionPrompt();
    });
    wrapper.querySelector('#ailw-d-bridge').addEventListener('click', () => openModal('bridge'));
    wrapper.querySelector('#ailw-d-dossier').addEventListener('click', () => openModal('dossier'));
    wrapper.querySelector('#ailw-d-summary').addEventListener('click', () => openModal('summary'));
    wrapper.querySelector('#ailw-d-world').addEventListener('click', () => openModal('world'));
    wrapper.querySelector('#ailw-d-interludes').addEventListener('click', () => openModal('interludes'));
    wrapper.querySelector('#ailw-d-settings').addEventListener('click', () => openModal('settings'));
}

// ============================================================================
// Slash Commands (Zero-Conflict Integration With Quick Replies & ST Macros!)
// ============================================================================

function registerSlashCommands() {
    const ctx = getSTContext();
    const Parser = ctx?.SlashCommandParser;
    const SlashCmd = ctx?.SlashCommand;
    if (!Parser || typeof Parser.addCommandObject !== 'function' || !SlashCmd?.fromProps) return;

    const defs = [
        { name: 'ailw-copy', help: 'Copy full SillyTavern prompt and open Google AI Studio', fn: () => { quickCopyFullAndOpen(); return ''; } },
        { name: 'ailw-delta', help: 'Copy smart delta turn prompt for ongoing AI Studio chat', fn: () => { quickCopyDeltaAndOpen(); return ''; } },
        { name: 'ailw-paste', help: 'Open AI Studio reply paste-back injector', fn: () => { openModal('bridge', true); return ''; } },
        { name: 'ailw-dossier', help: 'Open Multimodal Dossier, Voice DNA & Drift Auditor', fn: () => { openModal('dossier'); return ''; } },
        { name: 'ailw-summary', help: 'Open Scene HUD & Auto-Summarizer', fn: () => { openModal('summary'); return ''; } },
        { name: 'ailw-world', help: 'Open Knowledge Boundaries, Rumor Mill & Living World', fn: () => { openModal('world'); return ''; } },
        { name: 'ailw-interlude', help: 'Open Off-Screen Interludes & Live News Briefing', fn: () => { openModal('interludes'); return ''; } },
    ];

    for (const d of defs) {
        try {
            Parser.addCommandObject(
                SlashCmd.fromProps({
                    name: d.name,
                    callback: d.fn,
                    helpString: d.help,
                }),
            );
        } catch {
            // Silently ignore if ST version differs or command already registered
        }
    }
}

// ============================================================================
// Read-Only Non-Conflicting SillyTavern Event Hooks
// ============================================================================

function registerHooks() {
    const ctx = getSTContext();
    if (!ctx?.eventSource || !ctx?.eventTypes) return;
    const { eventSource, eventTypes } = ctx;

    if (eventTypes.CHAT_COMPLETION_PROMPT_READY) {
        eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, async (eventData) => {
            if (!getSettings().enabled) return;
            const msgs = Array.isArray(eventData?.chat) ? eventData.chat : [];
            if (!msgs.length) return;
            // Read-only capture: never mutates eventData so other extensions remain untouched!
            const sysMsgs = msgs
                .filter((m) => m.role === 'system')
                .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
            const convMsgs = msgs
                .filter((m) => m.role !== 'system')
                .map((m) => `${m.role === 'user' ? ctx.name1 || 'User' : ctx.name2 || 'Assistant'}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`);
            lastCapturedPrompt = {
                capturedAt: Date.now(),
                systemText: sysMsgs.join('\n\n'),
                conversationText: convMsgs.join('\n\n'),
            };
            if (getSettings().autoCopyOnGenerate) {
                const full = `=== SYSTEM INSTRUCTIONS ===\n${lastCapturedPrompt.systemText}\n\n=== CONVERSATION ===\n${lastCapturedPrompt.conversationText}`;
                if (await copyToClipboard(full)) {
                    markSessionCopied();
                    notify('Auto-copied exact SillyTavern prompt for Google AI Studio!', 'success');
                    if (getSettings().autoOpenAIStudio) openTargetWebAI('rp');
                }
            }
        });
    }

    if (eventTypes.GENERATE_AFTER_COMBINE_PROMPTS) {
        eventSource.on(eventTypes.GENERATE_AFTER_COMBINE_PROMPTS, async (eventData) => {
            if (!getSettings().enabled || !eventData?.prompt) return;
            lastCapturedPrompt = {
                capturedAt: Date.now(),
                systemText: '',
                conversationText: String(eventData.prompt),
            };
            if (getSettings().autoCopyOnGenerate) {
                if (await copyToClipboard(String(eventData.prompt))) {
                    markSessionCopied();
                    notify('Auto-copied exact SillyTavern text prompt!', 'success');
                    if (getSettings().autoOpenAIStudio) openTargetWebAI('rp');
                }
            }
        });
    }

    const syncEvents = [
        eventTypes.CHAT_CHANGED,
        eventTypes.MESSAGE_SENT,
        eventTypes.MESSAGE_RECEIVED,
        eventTypes.MESSAGE_DELETED,
    ].filter(Boolean);

    for (const evName of syncEvents) {
        eventSource.on(evName, () => {
            if (evName === eventTypes.CHAT_CHANGED) lastCapturedPrompt = null;
            refreshExtensionPrompt();
            renderQuickBar();
            renderHudStrip();
        });
    }
}

function initExtension() {
    if (initialized || !getSTContext()) return;
    initialized = true;
    getSettings();
    mountSettingsDrawer();
    renderQuickBar();
    renderHudStrip();
    registerHooks();
    registerSlashCommands();
    refreshExtensionPrompt();
    console.log('[AI Studio Living World Bridge v2.0] Loaded cleanly.');
}

if (typeof jQuery !== 'undefined') {
    jQuery(() => {
        const ctx = getSTContext();
        if (ctx?.eventSource && ctx?.eventTypes?.APP_READY) {
            ctx.eventSource.on(ctx.eventTypes.APP_READY, initExtension);
        }
        setTimeout(initExtension, 600);
    });
} else {
    window.addEventListener('DOMContentLoaded', () => setTimeout(initExtension, 600));
}
