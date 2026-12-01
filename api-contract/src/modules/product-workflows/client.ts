import type {Client} from '../../http/client'
export type ImageRef = {kind:'asset';id:string}
export type ResourceAction = {kind:'none'}|{kind:'internal_page';page:'feed'|'resources'|'legal'|'post';object_id?:string|null}|{kind:'external_link';url:string}|{kind:'phone';number:string}|{kind:'copy_text';text:string}
export interface ResourceInput {id?:string|null;revision:number;kind:'banner'|'qrcode'|'service'|'legal'|'tag'|'blocked_word';title:string;content:string;image_ref:ImageRef|null;action:ResourceAction;active:boolean;sort_order:number;starts_at:string|null;ends_at:string|null}
export interface PublishedResource extends ResourceInput {id:string;image_url:string|null}
export interface Artwork {id:string;image_ref:ImageRef;url?:string;width?:number;height?:number;size_bytes?:number;mime_type?:string}
export interface Confirmation {preview_id:string;digest:string}
export interface BusinessPreview<T> {id:string;digest:string;expires_at:string;summary:T;rendered?:string;sample?:boolean;requires_approval?:boolean}
export function createProductClient(client:Pick<Client,'requestResource'|'requestCollection'>){
 const {requestResource:r}=client
 const root=(s?:string)=>s?`/api/v1/schools/${encodeURIComponent(s)}`:'/api/v1/platform'
 return {
 resources:{
 list:(school?:string)=>r<PublishedResource[]>(`${root(school)}/${school?'published-resources':'resources'}`),
 preview:(school:string|undefined,input:ResourceInput)=>r<BusinessPreview<ResourceInput>>(`${root(school)}/resource-previews`,'POST',{...input,id:input.id??undefined}),
 confirm:(school:string|undefined,input:Confirmation)=>r<{id:string;published:boolean}>(`${root(school)}/resource-publications`,'POST',input),
 artwork:(school?:string,page=1,context='resource.school.read')=>client.requestCollection<Artwork>(`${root(school)}/resource-artwork?page[number]=${page}&page[size]=30${school ? '&context='+encodeURIComponent(context) : ''}`),
 upload:(school:string|undefined,bytes:ArrayBuffer,context='resource.school.write',usage?:'customer_contact_qr'|'qr_code')=>r<Artwork>(`${root(school)}/resource-artwork${school ? '?context='+encodeURIComponent(context) : ''}${usage ? `${school ? '&' : '?'}usage=${usage}` : ''}`,'POST',bytes),
 prepareContactQr:(id:string)=>r<{id:string;policy_version:number}>(`${root()}/resource-artwork/${encodeURIComponent(id)}/contact-qr-validation`,'POST',{}),
 qr:(school:string|undefined,url:string)=>r<Artwork>(`${root(school)}/resource-qrcodes`,'POST',{url}),
 },
 }
}
