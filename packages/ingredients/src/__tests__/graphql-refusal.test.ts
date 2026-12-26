/** D-428 § 5.3 — how an app that takes GraphQL says no inside a normal answer. */
import { expect, it } from 'vitest';
import { graphqlRefusal, graphqlRefusalLine } from '../graphql-refusal.js';

const said = (data: unknown, query = 'mutation M { change { id } }') => graphqlRefusal({ data }, query)?.map(graphqlRefusalLine);
const buffer = 'mutation P { createPost { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }';

it.each<[string, unknown, Array<string | undefined>, string?]>([
  ['Shopify', { productUpdate: { product: null, userErrors: [{ field: ['title'], message: "Title can't be blank" }] } }, ["Title can't be blank"]],
  ['Shopify, with the object as it stands', { orderUpdate: { order: { id: '1' }, userErrors: [{ field: null, message: 'Order is archived' }] } }, ['Order is archived']],
  ['Shopify, which variant', { productVariantsBulkUpdate: { userErrors: [{ field: ['variants', '0', 'price'], message: 'Price must be a number' }] } },
    ['variants.0.price: Price must be a number']],
  ['Shopify, a change of its with another name for the list', { productCreateMedia: { media: [], mediaUserErrors: [{ field: ['media'], message: 'Too large' }] } }, ['media: Too large']],
  ['Wave', { customerCreate: { didSucceed: false, customer: null, inputErrors: [{ path: ['input', 'name'], message: 'This field is required.', code: 'REQUIRED' }] } },
    ['name: This field is required.']],
  ['Wave, in a list', { invoiceCreate: { didSucceed: false, inputErrors: [{ path: ['input', 'items', 0, 'unitPrice'], message: 'Invalid.' }, { message: 'Second.' }] } },
    ['items.0.unitPrice: Invalid.', 'Second.']],
  ['Wave, with no reason', { invoiceSend: { didSucceed: false, inputErrors: null } }, []],
  ['Linear', { issueUpdate: { success: false, issue: null } }, []],
  ['Buffer', { createPost: { message: 'Text is required' } }, ['Text is required'], buffer],
  ['Buffer, with nothing in its message', { createPost: { message: null } }, [undefined], buffer],
  ['Buffer, each error type by its name', { createIdea: { message: 'Idea is empty' } }, ['Idea is empty'],
    'mutation I { createIdea { ... on Idea { id } ... on InvalidInputError { message } ... on LimitReachedError { message } } }'],
  ['Buffer, when the type is asked for', { createPost: { __typename: 'LimitReachedError', message: 'Queue is full', limit: 10 } }, ['Queue is full'], buffer],
  ['an error type with more than a message', { send: { message: 'No such number', code: 'INVALID' } }, ['No such number'],
    'mutation S { send { ... on Sent { id } ... on SendError { code, message } } }'],
  ['an error type with a part of its own', { send: { message: 'Slow down', extensions: { statusCode: 429 } } }, ['Slow down'],
    'mutation S { send { ... on Sent { id } ... on QueryError { message extensions { statusCode } } } }'],
  ['one of two changes', { a: { userErrors: [] }, b: { userErrors: [{ message: 'No such tag' }] } }, ['No such tag']],
  ['an error without words', { productUpdate: { userErrors: [{ field: ['id'] }, { message: ' ' }] } }, [undefined, undefined]],
])('%s says no', (_name, data, words, query) => { expect(said(data, query)).toEqual(words); });

it.each<[string, unknown, string?]>([
  ['Shopify', { productUpdate: { product: { id: '1' }, userErrors: [] } }],
  ['Shopify without the list', { productUpdate: { product: { id: '1' }, userErrors: null } }],
  ['Wave, whose own flag decides', { customerCreate: { didSucceed: true, inputErrors: [{ message: 'A note' }], customer: { id: '1' } } }],
  ['Linear', { issueUpdate: { success: true, issue: { id: '1' } } }],
  ['Buffer', { createPost: { post: { id: '1', error: { message: 'An older one' } } } }, buffer],
  ['Buffer, when the type is asked for', { createPost: { __typename: 'PostActionSuccess', post: { id: '1' } } }, buffer],
  ['an answer that is only a message', { ping: { message: 'Done' } }],
  ['an answer whose fields may be those of either type', { send: { message: 'Delivered' } },
    'mutation S { send { ... on Sent { message } ... on SendError { message } } }'],
  ['an answer that is only a message, beside a change whose error would be one', { createPost: { post: { id: '1' } }, notify: { message: 'Delivered' } },
    'mutation S { createPost { ... on PostActionSuccess { post { id } } ... on MutationError { message } } notify { message } }'],
  ['an answer with a field that only the object has', { send: { message: 'Delivered', id: '1' } },
    'mutation S { send { ... on Sent { id message } ... on SendError { message } } }'],
  ['a new record of an error, in an app that keeps them', { errorCreate: { __typename: 'TrackedError', message: 'Page not found' } }],
  ['a message beside its object', { createPost: { message: 'Queued', post: { id: '1' } } }, buffer],
  ['a word or a number', { deploymentStop: false, deploymentRestart: true, text: 'success', none: null, many: [] }],
  ['fields of its own beside the answer', { success: false, userErrors: [{ message: 'A field called that' }] }],
  ['nothing', null], ['a list', [[{ success: false }]]], ['words', 'success: false'],
])('%s is done, or at least does not say no', (_name, data, query) => { expect(said(data, query)).toBeUndefined(); });
