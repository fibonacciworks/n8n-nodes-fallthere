import { createHmac, timingSafeEqual } from 'node:crypto';
import { NodeApiError, NodeConnectionTypes } from 'n8n-workflow';
import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';

import { chiamaApi, tendinaTabelle } from '../Fallthere/comune';

/** The event triggers of the single catalog (`integrazioni/catalogo.json`, field `en`; «prossimamente» is not offered: to switch one on, add a line here). */
export const INNESCHI = [
	{ chiave: 'riga_nuova', nome: 'New Row', descrizione: 'Triggers when a new row is added to a table (optionally only one table)', evento: 'riga.creata', funzione: undefined, arricchisci: 'riga' },
	{ chiave: 'attivita_fatta', nome: 'Task Completed', descrizione: 'Triggers when a task is moved to a done status', evento: 'attivita.chiusa', funzione: 'attivita', arricchisci: 'riga' },
	{ chiave: 'modulo_ricevuto', nome: 'New Form Response', descrizione: 'Triggers when someone submits a form', evento: 'modulo.risposta', funzione: 'risposte', arricchisci: 'riga' },
	{ chiave: 'evento_nuovo', nome: 'New Calendar Event', descrizione: 'Triggers when an event is added to a calendar', evento: 'evento.creato', funzione: 'calendario', arricchisci: 'riga' },
	{ chiave: 'trattativa_vinta', nome: 'Deal Won', descrizione: 'Triggers when a deal is moved to a won stage', evento: 'trattativa.vinta', funzione: 'trattative', arricchisci: 'riga' },
	// { chiave: 'movimento_nuovo', nome: 'New Ledger Entry', evento: 'movimento.creato', ... }  ← coming soon (arrives with Bilancio)
] as const;

/** The subtitle shows the name of the chosen event, not the internal value. */
const SOTTOTITOLO = `={{ (${JSON.stringify(Object.fromEntries(INNESCHI.map((x) => [x.chiave, x.nome])))})[$parameter["innesco"]] }}`;

/** Quanto può essere vecchio un invio perché lo si accetti (secondi): lo stesso di `webhook/src/firma.ts`. */
export const TOLLERANZA_S = 300;
const VISTE_MAX = 100;

/** La firma di un invio: `sha256=` + HMAC-SHA256 del segreto su `<data>.<corpo esatto>`. */
export function firmaDiUnInvio(segreto: string, dataS: string | number, corpo: Buffer | string): string {
	return 'sha256=' + createHmac('sha256', segreto).update(`${dataS}.`).update(corpo).digest('hex');
}

/** La firma torna? Data dentro la tolleranza e confronto a tempo costante. */
export function firmaGiusta(segreto: string, dataS: unknown, corpo: Buffer | string, firma: unknown, adessoS: number = Math.floor(Date.now() / 1000)): boolean {
	const data = Number(dataS);
	if (typeof firma !== 'string' || !/^\d+$/.test(String(dataS ?? '')) || !Number.isFinite(data) || Math.abs(adessoS - data) > TOLLERANZA_S) return false;
	const attesa = Buffer.from(firmaDiUnInvio(segreto, String(dataS), corpo));
	const arrivata = Buffer.from(firma);
	return attesa.length === arrivata.length && timingSafeEqual(attesa, arrivata);
}

function inneschiDi(chiave: string) {
	return INNESCHI.find((x) => x.chiave === chiave) ?? INNESCHI[0];
}

export class FalltherTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Fallthere Trigger',
		name: 'falltherTrigger',
		icon: { light: 'file:../../icons/fallthere.svg', dark: 'file:../../icons/fallthere.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: SOTTOTITOLO,
		description: 'Starts the workflow when something happens in Fallthere',
		defaults: { name: 'Fallthere Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'falltherApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Event',
				name: 'innesco',
				type: 'options',
				options: INNESCHI.map((x) => ({ name: x.nome, value: x.chiave, description: x.descrizione })),
				default: 'riga_nuova',
			},
			{
				displayName: 'Only This Table Name or ID',
				name: 'tabella',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTabelle', loadOptionsDependsOn: ['innesco'] },
				default: '',
				description: 'Leave empty to trigger on all tables. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
		],
	};

	methods = {
		loadOptions: {
			async getTabelle(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const innesco = inneschiDi(String(this.getCurrentNodeParameter('innesco') ?? 'riga_nuova'));
				return [{ name: 'All Tables', value: '' }, ...(await tendinaTabelle(this, innesco.funzione))];
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const dati = this.getWorkflowStaticData('node');
				if (!dati.webhookId) return false;
				try {
					const w = await chiamaApi<{ indirizzo?: string; eventi?: string[]; attivo?: boolean }>(this, 'GET', `/v1/webhook/${dati.webhookId as string}`);
					return w.indirizzo === this.getNodeWebhookUrl('default');
				} catch (errore) {
					if (errore instanceof NodeApiError && String(errore.httpCode) === '404') {
						delete dati.webhookId;
						delete dati.segreto;
						return false;
					}
					throw new NodeApiError(this.getNode(), errore as unknown as JsonObject);
				}
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const innesco = inneschiDi(this.getNodeParameter('innesco') as string);
				const nata = await chiamaApi<{ id: string; segreto: string }>(this, 'POST', '/v1/webhook', {
					corpo: { indirizzo: this.getNodeWebhookUrl('default') as string, eventi: [innesco.evento], nome: `n8n: ${this.getNode().name}`.slice(0, 60) },
				});
				if (!nata.id || !nata.segreto) return false;
				const dati = this.getWorkflowStaticData('node');
				dati.webhookId = nata.id;
				dati.segreto = nata.segreto;
				dati.viste = [];
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const dati = this.getWorkflowStaticData('node');
				if (dati.webhookId) {
					try {
						await chiamaApi(this, 'DELETE', `/v1/webhook/${dati.webhookId as string}`);
					} catch (errore) {
						// Già tolto a mano in Fallthere: va bene lo stesso.
						if (!(errore instanceof NodeApiError && String(errore.httpCode) === '404')) return false;
					}
				}
				delete dati.webhookId;
				delete dati.segreto;
				delete dati.viste;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const richiesta = this.getRequestObject();
		const risposta = this.getResponseObject();
		const intestazioni = this.getHeaderData() as Record<string, string | string[] | undefined>;
		const uno = (nome: string): string | undefined => {
			const v = intestazioni[nome];
			return Array.isArray(v) ? v[0] : v;
		};
		const dati = this.getWorkflowStaticData('node');
		const rifiuta = (stato: number, perche: string): IWebhookResponseData => {
			risposta.status(stato).json({ ok: false, perche });
			return { noWebhookResponse: true };
		};

		// 1. La firma, sul corpo esatto (byte per byte), a tempo costante, con la data entro 5 minuti.
		const corpoEsatto = (richiesta as unknown as { rawBody?: Buffer | string }).rawBody;
		if (!dati.segreto || corpoEsatto === undefined) return rifiuta(401, 'invio_non_valido');
		if (!firmaGiusta(String(dati.segreto), uno('x-fallthere-data'), corpoEsatto, uno('x-fallthere-firma'))) return rifiuta(401, 'invio_non_valido');

		// 2. Una prova: si risponde «ricevuto» e il flusso non parte.
		if (uno('x-fallthere-prova') === '1') {
			risposta.status(200).json({ ok: true, prova: true });
			return { noWebhookResponse: true };
		}

		let invio: { id?: string; evento?: string; creato_il?: string; dati?: IDataObject };
		try {
			invio = JSON.parse(Buffer.from(corpoEsatto).toString('utf8'));
		} catch {
			return rifiuta(400, 'corpo_non_json');
		}
		const innesco = inneschiDi(this.getNodeParameter('innesco') as string);
		const consegna = uno('x-fallthere-consegna') ?? invio.id ?? '';
		const contenuto = invio.dati ?? {};
		const rispondiOk = (ignorato: string): IWebhookResponseData => {
			risposta.status(200).json({ ok: true, ignorato });
			return { noWebhookResponse: true };
		};

		// 3. L'evento giusto, la Tabella scelta, e mai due volte la stessa consegna (la consegna è «almeno una volta»).
		if (invio.evento !== innesco.evento) return rispondiOk('altro_evento');
		const tabella = String(this.getNodeParameter('tabella', '') ?? '');
		if (tabella && contenuto.tabella !== tabella) return rispondiOk('altra_tabella');
		const viste = (Array.isArray(dati.viste) ? dati.viste : []) as string[];
		if (consegna && viste.includes(consegna)) return rispondiOk('doppione');
		if (consegna) dati.viste = [...viste, consegna].slice(-VISTE_MAX);

		// 4. L'uscita: l'id è quello di consegna (per scartare i doppioni a valle), i dati dell'evento, e la riga com'è adesso.
		// ⚠️ `dati.id` (la riga, la pagina) ha lo stesso nome dell'id di consegna: vince la consegna (il catalogo), e l'altro resta in `elemento_id`.
		const uscita: IDataObject = { ...contenuto, id: consegna, evento: invio.evento, creato_il: invio.creato_il, ...(contenuto.id !== undefined ? { elemento_id: contenuto.id } : {}) };
		if (innesco.arricchisci === 'riga' && typeof contenuto.id === 'string') {
			try {
				uscita.riga = await chiamaApi(this, 'GET', `/v1/righe/${contenuto.id}`);
			} catch {
				// La lettura non riesce (la riga non si vede più, o la chiave non basta): l'evento parte lo stesso, senza la riga.
			}
		}
		return { workflowData: [this.helpers.returnJsonArray(uscita)] };
	}
}
