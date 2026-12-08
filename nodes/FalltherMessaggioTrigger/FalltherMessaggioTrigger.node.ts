import { NodeConnectionTypes } from 'n8n-workflow';
import type { IDataObject, ILoadOptionsFunctions, INodeExecutionData, INodePropertyOptions, INodeType, INodeTypeDescription, IPollFunctions } from 'n8n-workflow';

import { chiamaApi, tendinaDirette } from '../Fallthere/comune';

interface Messaggio {
	id: string;
	autore?: { id: string; nome: string };
	ruolo?: string;
	testo: string;
	quando: string;
}

/** Al più quante pagine di messaggi si leggono per giro (da 50): oltre, i più vecchi si lasciano. */
const PAGINE_MAX = 5;

/**
 * **Messaggio nuovo** (catalogo: `messaggio_nuovo`): non c'è un evento webhook, si interroga `GET /v1/messaggi/dirette/{id}` a ogni controllo di n8n e si tiene,
 * nei dati statici, l'ultimo id visto per conversazione. Doppioni: per id del messaggio.
 */
export class FalltherMessaggioTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Fallthere Message Trigger',
		name: 'falltherMessaggioTrigger',
		icon: { light: 'file:../../icons/fallthere.svg', dark: 'file:../../icons/fallthere.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: 'New Direct Message',
		description: 'Triggers when a new message arrives in a direct conversation',
		defaults: { name: 'Fallthere New Message' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'falltherApi', required: true }],
		properties: [
			{
				displayName: 'Conversation Name or ID',
				name: 'conversazione',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getDirette' },
				default: '',
				description: 'Leave empty for all direct conversations. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Include My Messages',
				name: 'ancheMiei',
				type: 'boolean',
				default: false,
				description: "Whether to also trigger on messages written by the person this API key belongs to (off by default, so a workflow doesn't answer itself)",
			},
		],
	};

	methods = {
		loadOptions: {
			async getDirette(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return [{ name: 'All Conversations', value: '' }, ...(await tendinaDirette(this))];
			},
		},
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const dati = this.getWorkflowStaticData('node');
		const ultimi = (dati.ultimi ?? {}) as Record<string, string>;
		const scelta = String(this.getNodeParameter('conversazione', '') ?? '');
		const ancheMiei = this.getNodeParameter('ancheMiei', false) as boolean;
		const prova = this.getMode() === 'manual';
		const io = ancheMiei ? '' : ((await chiamaApi<{ persona?: { id: string } }>(this, 'GET', '/v1/me')).persona?.id ?? '');

		const conversazioni = scelta
			? [scelta]
			: (await chiamaApi<{ dati: Array<{ id: string }> }>(this, 'GET', '/v1/messaggi/dirette', { qs: { limite: 100 } })).dati.map((d) => d.id);

		const nuovi: INodeExecutionData[] = [];
		for (const conversazione of conversazioni) {
			// I messaggi arrivano dal più nuovo al più vecchio: ci si ferma all'ultimo già visto.
			const visto = ultimi[conversazione];
			const trovati: Messaggio[] = [];
			let dopo: string | null | undefined;
			for (let pagina = 0; pagina < PAGINE_MAX; pagina++) {
				const r = await chiamaApi<{ dati: Messaggio[]; prossimo?: string | null }>(this, 'GET', `/v1/messaggi/dirette/${encodeURIComponent(conversazione)}`, {
					qs: { limite: visto ? 50 : 1, ...(dopo ? { dopo } : {}) },
				});
				let fermo = false;
				for (const m of r.dati) {
					if (m.id === visto) {
						fermo = true;
						break;
					}
					trovati.push(m);
				}
				dopo = r.prossimo;
				if (fermo || !dopo || !visto) break;
			}
			if (trovati.length) ultimi[conversazione] = trovati[0]!.id;
			// Il primo giro non fa partire il passato: segna dov'è arrivato (in prova a mano, per far vedere com'è fatto, esce l'ultimo).
			if (!visto && !prova) continue;
			for (const m of trovati.reverse()) {
				if (io && m.autore?.id === io) continue;
				nuovi.push({ json: { id: m.id, conversazione, autore: (m.autore ?? null) as IDataObject | null, testo: m.testo, quando: m.quando } as IDataObject });
			}
		}
		if (!prova) dati.ultimi = ultimi;
		return nuovi.length ? [nuovi] : null;
	}
}
