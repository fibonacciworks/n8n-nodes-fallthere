import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
	ResourceMapperField,
	ResourceMapperFields,
} from 'n8n-workflow';

import { chiamaApi, colonneDi, soloLaData, tendinaDirette, tendinaTabelle, tendinaTeam } from './comune';
import type { Colonna } from './comune';

/** The actions of the single catalog (`integrazioni/catalogo.json`, field `en`): names and descriptions are the ones from there (guard: prove/lingue.test.mts). */
export const AZIONI = [
	{ chiave: 'crea_riga', risorsa: 'riga', nome: 'Row', operazione: 'crea', titolo: 'Create Row', descrizione: 'Creates a row in a table, with its title and column values.' },
	{ chiave: 'crea_attivita', risorsa: 'attivita', nome: 'Task', operazione: 'crea', titolo: 'Create Task', descrizione: 'Creates a task, with a due date and assignees.' },
	{ chiave: 'crea_evento', risorsa: 'evento', nome: 'Calendar Event', operazione: 'crea', titolo: 'Create Calendar Event', descrizione: 'Creates an event in a calendar.' },
	{ chiave: 'crea_contatto', risorsa: 'contatto', nome: 'Contact (Company)', operazione: 'crea', titolo: 'Create Contact (Company)', descrizione: 'Creates a company in Companies; if the domain already exists, no duplicate is created.' },
	{ chiave: 'crea_documento', risorsa: 'documento', nome: 'Document', operazione: 'crea', titolo: 'Create Document', descrizione: 'Creates a document in a team, with Markdown text.' },
	{ chiave: 'scrivi_messaggio', risorsa: 'messaggio', nome: 'Direct Message', operazione: 'scrivi', titolo: 'Send Direct Message', descrizione: 'Sends a message in a direct conversation.' },
] as const;

/** The subtitle shows the name of the chosen action, not the internal value. */
const SOTTOTITOLO = `={{ (${JSON.stringify(Object.fromEntries(AZIONI.map((a) => [a.risorsa, a.titolo])))})[$parameter["risorsa"]] }}`;

/** Il genere di Tabella che serve a ogni risorsa (le tendine di `GET /v1/tabelle?funzione=…`). */
const FUNZIONE_DELLA_RISORSA: Record<string, string | undefined> = { riga: undefined, attivita: 'attivita', evento: 'calendario' };

const CON_TABELLA = ['riga', 'attivita', 'evento'];

function operazioni(): INodeProperties[] {
	return AZIONI.map((a) => ({
		displayName: 'Operation',
		name: 'operazione',
		type: 'options' as const,
		noDataExpression: true,
		displayOptions: { show: { risorsa: [a.risorsa] } },
		options: [{ name: a.titolo, value: a.operazione, description: a.descrizione, action: a.titolo }],
		default: a.operazione,
	}));
}

const proprieta: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'risorsa',
		type: 'options',
		noDataExpression: true,
		options: AZIONI.map((a) => ({ name: a.nome, value: a.risorsa })),
		default: 'riga',
	},
	...operazioni(),
	{
		displayName: 'Table Name or ID',
		name: 'tabella',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getTabelle', loadOptionsDependsOn: ['risorsa'] },
		displayOptions: { show: { risorsa: CON_TABELLA } },
		default: '',
		description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	},
	{
		displayName: 'Title',
		name: 'titolo',
		type: 'string',
		required: true,
		displayOptions: { show: { risorsa: [...CON_TABELLA, 'documento'] } },
		default: '',
		description: 'The title of the row (or of the document)',
	},
	{
		displayName: 'Due Date',
		name: 'scadenza',
		type: 'dateTime',
		displayOptions: { show: { risorsa: ['attivita'] } },
		default: '',
		description: 'Goes in the first date column of the table; only the day is kept (the API does not accept a time)',
	},
	{
		displayName: 'Assigned To',
		name: 'assegnata',
		type: 'string',
		displayOptions: { show: { risorsa: ['attivita'] } },
		default: '',
		placeholder: 'Jane Doe, john@example.com',
		description: 'Names or email addresses of people in the team, separated by commas',
	},
	{
		displayName: 'Date',
		name: 'quando',
		type: 'dateTime',
		displayOptions: { show: { risorsa: ['evento'] } },
		default: '',
		description: 'Goes in the first date column of the calendar; only the day is kept',
	},
	{
		displayName: 'Columns',
		name: 'colonne',
		type: 'resourceMapper',
		noDataExpression: true,
		default: { mappingMode: 'defineBelow', value: null },
		displayOptions: { show: { risorsa: CON_TABELLA } },
		typeOptions: {
			loadOptionsDependsOn: ['tabella'],
			resourceMapper: {
				resourceMapperMethod: 'getColonne',
				mode: 'add',
				fieldWords: { singular: 'column', plural: 'columns' },
				addAllFields: false,
				supportAutoMap: true,
			},
		},
	},
	{
		displayName: 'Name',
		name: 'nome',
		type: 'string',
		required: true,
		displayOptions: { show: { risorsa: ['contatto'] } },
		default: '',
		description: 'The name of the company',
	},
	{
		displayName: 'Domain',
		name: 'dominio',
		type: 'string',
		displayOptions: { show: { risorsa: ['contatto'] } },
		default: '',
		placeholder: 'acme.com',
		description: 'If the domain already exists, no duplicate is created',
	},
	{
		displayName: 'Team Name or ID',
		name: 'team',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getTeam' },
		displayOptions: { show: { risorsa: ['documento'] } },
		default: '',
		description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	},
	{
		displayName: 'Text',
		name: 'testo',
		type: 'string',
		typeOptions: { rows: 4 },
		displayOptions: { show: { risorsa: ['documento'] } },
		default: '',
		description: 'The text of the document, in Markdown',
	},
	{
		displayName: 'Conversation Name or ID',
		name: 'conversazione',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getDirette' },
		displayOptions: { show: { risorsa: ['messaggio'] } },
		default: '',
		description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	},
	{
		displayName: 'Message',
		name: 'messaggio',
		type: 'string',
		typeOptions: { rows: 3 },
		required: true,
		displayOptions: { show: { risorsa: ['messaggio'] } },
		default: '',
		description: 'The text to send (4000 characters at most)',
	},
];

function tipoDelCampo(c: Colonna): ResourceMapperField['type'] {
	switch (c.tipo) {
		case 'number':
			return 'number';
		case 'date':
			return 'dateTime';
		case 'checkbox':
			return 'boolean';
		case 'select':
		case 'status':
			return 'options';
		default:
			return 'string';
	}
}

/** I valori delle colonne scelti nel mappatore: via quelli vuoti, le date col solo giorno. */
export function valoriDelMappatore(mappatore: unknown, colonne: Colonna[]): IDataObject {
	const valore = ((mappatore as { value?: IDataObject | null } | undefined)?.value ?? {}) as IDataObject;
	const fuori: IDataObject = {};
	for (const [chiave, v] of Object.entries(valore)) {
		if (v === undefined || v === null || v === '') continue;
		const colonna = colonne.find((c) => c.chiave === chiave || c.nome === chiave);
		fuori[chiave] = colonna?.tipo === 'date' ? soloLaData(v) : (v as IDataObject[string]);
	}
	return fuori;
}

export class Fallthere implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Fallthere',
		name: 'fallthere',
		icon: { light: 'file:../../icons/fallthere.svg', dark: 'file:../../icons/fallthere.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: SOTTOTITOLO,
		description: 'Create rows, tasks, calendar events, companies, documents and direct messages in Fallthere',
		defaults: { name: 'Fallthere' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'falltherApi', required: true }],
		properties: proprieta,
	};

	methods = {
		loadOptions: {
			async getTeam(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await tendinaTeam(this);
			},
			async getTabelle(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const risorsa = String(this.getCurrentNodeParameter('risorsa') ?? 'riga');
				return await tendinaTabelle(this, FUNZIONE_DELLA_RISORSA[risorsa]);
			},
			async getDirette(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await tendinaDirette(this);
			},
		},
		resourceMapping: {
			async getColonne(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const tabella = String(this.getNodeParameter('tabella', '') ?? '');
				if (!tabella) return { fields: [] };
				const colonne = await colonneDi(this, tabella);
				return {
					fields: colonne
						.filter((c) => c.si_scrive)
						.map((c) => ({
							id: c.chiave,
							displayName: c.nome,
							required: false,
							defaultMatch: false,
							canBeUsedToMatch: false,
							display: true,
							type: tipoDelCampo(c),
							...(c.scelte?.length ? { options: c.scelte.map((s) => ({ name: s, value: s })) } : {}),
						})),
				};
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const elementi = this.getInputData();
		const fuori: INodeExecutionData[] = [];
		for (let i = 0; i < elementi.length; i++) {
			try {
				const risorsa = this.getNodeParameter('risorsa', i) as string;
				let risultato: IDataObject;
				if (CON_TABELLA.includes(risorsa)) {
					risultato = await creaRiga(this, i, risorsa);
				} else if (risorsa === 'contatto') {
					const dominio = String(this.getNodeParameter('dominio', i, '')).trim();
					risultato = await chiamaApi(this, 'POST', '/v1/aziende', {
						corpo: { nome: String(this.getNodeParameter('nome', i)), ...(dominio ? { dominio } : {}) },
					});
				} else if (risorsa === 'documento') {
					const testo = String(this.getNodeParameter('testo', i, ''));
					risultato = await chiamaApi(this, 'POST', `/v1/spazi/${encodeURIComponent(String(this.getNodeParameter('team', i)))}/pagine`, {
						corpo: { tipo: 'documento', titolo: String(this.getNodeParameter('titolo', i)), ...(testo ? { testo } : {}) },
					});
				} else if (risorsa === 'messaggio') {
					risultato = await chiamaApi(this, 'POST', `/v1/messaggi/dirette/${encodeURIComponent(String(this.getNodeParameter('conversazione', i)))}`, {
						corpo: { testo: String(this.getNodeParameter('messaggio', i)) },
					});
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown resource: ${risorsa}`, { itemIndex: i });
				}
				fuori.push(...this.helpers.constructExecutionMetaData(this.helpers.returnJsonArray(risultato), { itemData: { item: i } }));
			} catch (errore) {
				if (this.continueOnFail()) {
					fuori.push({ json: { errore: (errore as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (errore instanceof NodeApiError || errore instanceof NodeOperationError) {
					errore.context.itemIndex = i;
					throw new NodeApiError(this.getNode(), errore as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), errore as Error, { itemIndex: i });
			}
		}
		return [fuori];
	}
}

/** Riga, attività ed evento: nascono con `POST /v1/tabelle/{id}/righe`; l'attività ha anche chi la fa (`PUT /v1/righe/{id}/assegnati`). */
async function creaRiga(ctx: IExecuteFunctions, i: number, risorsa: string): Promise<IDataObject> {
	const tabella = String(ctx.getNodeParameter('tabella', i));
	const colonne = await colonneDi(ctx, tabella);
	const valori = valoriDelMappatore(ctx.getNodeParameter('colonne', i, {}), colonne);
	const data = risorsa === 'attivita' ? ctx.getNodeParameter('scadenza', i, '') : risorsa === 'evento' ? ctx.getNodeParameter('quando', i, '') : '';
	if (data) {
		const colonnaData = colonne.find((c) => c.tipo === 'date' && c.si_scrive);
		if (!colonnaData) throw new NodeOperationError(ctx.getNode(), 'This table has no date column to put the date in.', { itemIndex: i });
		valori[colonnaData.chiave] = soloLaData(data);
	}
	const nata = await chiamaApi<{ id: string }>(ctx, 'POST', `/v1/tabelle/${encodeURIComponent(tabella)}/righe`, {
		corpo: { titolo: String(ctx.getNodeParameter('titolo', i)), valori },
	});
	if (risorsa === 'attivita') {
		const persone = String(ctx.getNodeParameter('assegnata', i, ''))
			.split(/[,\n]/)
			.map((p) => p.trim())
			.filter(Boolean);
		if (persone.length) await chiamaApi(ctx, 'PUT', `/v1/righe/${nata.id}/assegnati`, { corpo: { persone } });
	}
	// La riga com'è adesso (con chi è assegnata), per i nodi che vengono dopo.
	return await chiamaApi(ctx, 'GET', `/v1/righe/${nata.id}`);
}
