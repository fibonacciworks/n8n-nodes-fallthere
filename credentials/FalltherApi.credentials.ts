import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class FalltherApi implements ICredentialType {
	name = 'falltherApi';

	displayName = 'Fallthere API';

	icon = { light: 'file:../icons/fallthere.svg', dark: 'file:../icons/fallthere.dark.svg' } as const;

	documentationUrl = 'https://fallthere.com';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Create it in Fallthere under Settings › Integrations › API keys: for all teams (webhooks need this) and, for actions, with write access. It starts with «pfapi_» and is shown only once.',
		},
		{
			displayName: 'API URL',
			name: 'indirizzo',
			type: 'string',
			default: 'https://api.fallthere.com',
			description: 'Defaults to https://api.fallthere.com. Change it only if your organization has its own address.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.indirizzo}}',
			url: '/v1/me',
		},
	};
}
