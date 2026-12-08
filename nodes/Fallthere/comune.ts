import { NodeApiError } from 'n8n-workflow';
import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	IPollFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';

export type Contesto =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| IHookFunctions
	| IPollFunctions
	| IWebhookFunctions;

export const INDIRIZZO_DI_SERIE = 'https://api.fallthere.com';

/** Una colonna come la dà `GET /v1/tabelle/{id}`. */
export interface Colonna {
	chiave: string;
	nome: string;
	tipo: string;
	scelte?: string[];
	si_scrive: boolean;
}

/**
 * An API error `{"errore":{"codice","messaggio","richiesta","dettagli":[{campo,perche}]}}`, in words. The API speaks Italian: a code we know gets the English
 * sentence from `ERRORI_NOTI` and the original message stays in the details; an unknown code shows the message as it arrived.
 */
export function dettaglioErrore(corpo: unknown, stato: number): { messaggio: string; descrizione: string } {
	const errore = (corpo as { errore?: { codice?: string; messaggio?: string; richiesta?: string; dettagli?: Array<{ campo?: string; perche?: string }> } } | null)?.errore;
	if (!errore) {
		return { messaggio: `Fallthere returned an error (${stato})`, descrizione: typeof corpo === 'string' ? corpo.slice(0, 300) : '' };
	}
	const dettagli = (errore.dettagli ?? []).map((d) => `${d.campo ?? '?'}: ${d.perche ?? ''}`.trim());
	const parti = [errore.codice ? `Code: ${errore.codice}` : '', errore.richiesta ? `Request: ${errore.richiesta}` : ''].filter(Boolean);
	const noto = errore.codice ? ERRORI_NOTI[errore.codice] : undefined;
	const originale = noto && errore.messaggio && errore.messaggio !== noto ? `Original message: ${errore.messaggio}` : '';
	return {
		messaggio: noto ?? errore.messaggio ?? `Fallthere returned an error (${stato})`,
		descrizione: [...dettagli, parti.join(' · '), originale].filter(Boolean).join('\n'),
	};
}

/** The known API error codes (`CODICI` in `api/src/risposte.ts`), in English; the Italian build maps each sentence back to the API's own (`prove/it.json`). */
export const ERRORI_NOTI: Readonly<Record<string, string>> = {
	chiave_mancante: 'The API key is missing: send it as "Authorization: Bearer pfapi_…".',
	chiave_non_valida: 'This API key is not valid: it is malformed, or it is not a Fallthere key.',
	chiave_revocata: 'This API key has been revoked: an organization admin has to create a new one.',
	chiave_scaduta: 'This API key has expired: an organization admin has to create a new one.',
	chiave_sospesa: 'This API key is suspended: the person it works for has left the organization, Pan is switched off for the whole organization, or an admin has turned off personal keys.',
	dal_browser: "Not from a browser: a key in a web page would be everyone's. Call the API from your server.",
	troppe_richieste: 'Too many requests: try again in a moment (see the "Retry-After" header).',
	limite_organizzazione: "The organization has used all of this minute's requests, across all its keys: try again in a moment (see the \"Retry-After\" header).",
	limite_giornaliero: "This key has used all of today's requests: the count restarts at midnight UTC (see the \"Retry-After\" header).",
	limite_giornaliero_organizzazione: "The organization has used all of today's requests, across all its keys: the count restarts at midnight UTC (see the \"Retry-After\" header).",
	ambito_non_ammesso: 'This key does not work on this kind of item: an organization admin has to create one with the right scope.',
	richiesta_non_valida: 'The request is not valid.',
	id_non_valido: 'An identifier is not in the right form (a UUID).',
	cursore_non_valido: 'The cursor ("dopo") is not valid: use the one from the last response.',
	corpo_troppo_grande: 'The request is too large.',
	tipo_non_supportato: 'The request body must be application/json.',
	non_trovata: "Fallthere can't find this item: it may no longer exist, or it is outside what this key can see.",
	metodo_non_ammesso: 'This address does not allow this method.',
	solo_lettura: 'This key is read-only: to write, an organization admin has to create a key with write access.',
	non_permesso: "The person this key works for isn't allowed to do this here.",
	esportazione_chiusa: 'The API cannot read here: whoever manages this page has turned off "Export".',
	esportazione_spenta: 'The organization has turned off export: the API cannot read.',
	non_disponibile: 'The People table cannot be read from here: people are seen in Fallthere.',
	valori_non_validi: 'Some values do not fit their columns: nothing was written.',
	non_valida: 'What you sent cannot be done.',
	guasto: 'The database is not responding right now: try again in a moment.',
	errore_interno: 'Something broke on the Fallthere side: try again in a moment.',
};

/** L'indirizzo dell'API, senza la barra finale. */
export async function indirizzoDellApi(ctx: Contesto): Promise<string> {
	const c = (await ctx.getCredentials('falltherApi')) as IDataObject;
	return String(c.indirizzo || INDIRIZZO_DI_SERIE).replace(/\/+$/, '');
}

/**
 * Una chiamata all'API di Fallthere con la credenziale (Bearer). Un errore dell'API diventa un `NodeApiError` leggibile
 * (il messaggio dell'API, i campi che non vanno, il numero della richiesta).
 */
export async function chiamaApi<T = IDataObject>(
	ctx: Contesto,
	metodo: IHttpRequestMethods,
	percorso: string,
	opzioni: { corpo?: IDataObject; qs?: IDataObject } = {},
): Promise<T> {
	const base = await indirizzoDellApi(ctx);
	const richiesta: IHttpRequestOptions = {
		method: metodo,
		url: base + percorso,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		...(opzioni.corpo ? { body: opzioni.corpo } : {}),
		...(opzioni.qs ? { qs: opzioni.qs } : {}),
	};
	let risposta: { statusCode: number; body: unknown };
	try {
		risposta = (await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'falltherApi', richiesta)) as { statusCode: number; body: unknown };
	} catch (errore) {
		throw new NodeApiError(ctx.getNode(), errore as JsonObject, {
			message: 'Could not reach Fallthere',
			description: `Check the API URL in the credential (${base}).`,
		});
	}
	if (risposta.statusCode >= 400) {
		const { messaggio, descrizione } = dettaglioErrore(risposta.body, risposta.statusCode);
		throw new NodeApiError(ctx.getNode(), (typeof risposta.body === 'object' && risposta.body ? risposta.body : { errore: String(risposta.body) }) as JsonObject, {
			message: messaggio,
			description: descrizione,
			httpCode: String(risposta.statusCode),
		});
	}
	return risposta.body as T;
}

/** Tutti gli elementi di un elenco (`{dati, prossimo}`), seguendo il cursore. */
export async function elenco<T = IDataObject>(ctx: Contesto, percorso: string, qs: IDataObject = {}, paginemax = 20): Promise<T[]> {
	const fuori: T[] = [];
	let dopo: string | null | undefined;
	for (let i = 0; i < paginemax; i++) {
		const r = await chiamaApi<{ dati: T[]; prossimo?: string | null }>(ctx, 'GET', percorso, { qs: { ...qs, limite: 100, ...(dopo ? { dopo } : {}) } });
		fuori.push(...(r.dati ?? []));
		dopo = r.prossimo;
		if (!dopo) break;
	}
	return fuori;
}

/** Le tendine: i team, le Tabelle (di un genere), le conversazioni dirette. */
export async function tendinaTeam(ctx: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const team = await elenco<{ id: string; nome: string }>(ctx, '/v1/spazi');
	return team.map((t) => ({ name: t.nome, value: t.id }));
}

export async function tendinaTabelle(ctx: ILoadOptionsFunctions, funzione?: string): Promise<INodePropertyOptions[]> {
	const tabelle = await elenco<{ id: string; titolo: string; spazio?: { nome: string } }>(ctx, '/v1/tabelle', funzione ? { funzione } : {});
	return tabelle.map((t) => ({ name: t.spazio?.nome ? `${t.titolo} (${t.spazio.nome})` : t.titolo, value: t.id }));
}

export async function tendinaDirette(ctx: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const dirette = await elenco<{ id: string; persone: Array<{ nome: string }> }>(ctx, '/v1/messaggi/dirette');
	return dirette.map((d) => ({ name: d.persone.map((p) => p.nome).join(', ') || 'Conversation', value: d.id }));
}

/** Le colonne di una Tabella. */
export async function colonneDi(ctx: Contesto, tabella: string): Promise<Colonna[]> {
	const t = await chiamaApi<{ colonne: Colonna[] }>(ctx, 'GET', `/v1/tabelle/${encodeURIComponent(tabella)}`);
	return t.colonne ?? [];
}

/**
 * Una data come la vuole l'API: `2026-10-15`, `15/10/2026` o una parola («domani»). ⚠️ Un'ora o un fuso («2026-12-20T09:30:00.000Z») l'API la **rifiuta**
 * (422 «non è una data»): n8n dà le date con l'ora, quindi si tiene il giorno.
 */
export function soloLaData(valore: unknown): string {
	if (valore instanceof Date) return valore.toISOString().slice(0, 10);
	const t = String(valore ?? '').trim();
	const m = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(t);
	return m ? m[1]! : t;
}
