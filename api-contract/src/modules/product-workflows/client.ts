import type {Client} from '../../http/client'
export type ImageRef = {kind:'asset';id:string}
export interface Artwork {id:string;image_ref:ImageRef;url?:string;width?:number;height?:number;size_bytes?:number;mime_type?:string}
export function createProductClient(client:Pick<Client,'requestResource'|'requestCollection'>){
 const {requestResource:r}=client
 const root=(s?:string)=>s?`/api/v1/schools/${encodeURIComponent(s)}`:'/api/v1/platform'
 return {
 artwork:{
 list:(school?:string,page=1,context='operation.banner.read')=>client.requestCollection<Artwork>(`${root(school)}/resource-artwork?page[number]=${page}&page[size]=30${school ? '&context='+encodeURIComponent(context) : ''}`),
 // customer_contact_qr 成功响应保证服务端已完成当前二维码策略校验；既有素材仍须 prepareContactQr。
 upload:(school:string|undefined,bytes:ArrayBuffer,context='operation.banner.create',usage?:'customer_contact_qr'|'qr_code')=>r<Artwork>(`${root(school)}/resource-artwork${school ? '?context='+encodeURIComponent(context) : ''}${usage ? `${school ? '&' : '?'}usage=${usage}` : ''}`,'POST',bytes),
 prepareContactQr:(id:string)=>r<{id:string;policy_version:number}>(`${root()}/resource-artwork/${encodeURIComponent(id)}/contact-qr-validation`,'POST',{}),
 },
 }
}
