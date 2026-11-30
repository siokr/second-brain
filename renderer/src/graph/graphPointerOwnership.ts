export type PointerOwner = { pointerId: number; captureTarget: Element }
export function canStartGraphPointer(event: Pick<PointerEvent,'button'|'isPrimary'>): boolean { return event.isPrimary && (event.button === 0 || event.button === 1) }
export function ownsGraphPointer(owner: PointerOwner | null, event: Pick<PointerEvent,'pointerId'>): boolean { return owner?.pointerId === event.pointerId }
export function captureGraphPointer(event: PointerEvent): PointerOwner { const captureTarget=event.currentTarget as Element; try { (captureTarget as Element & {setPointerCapture(id:number):void}).setPointerCapture(event.pointerId) } catch {}; return {pointerId:event.pointerId,captureTarget} }
export function releaseGraphPointer(owner: PointerOwner): void { try { (owner.captureTarget as Element & {releasePointerCapture(id:number):void}).releasePointerCapture(owner.pointerId) } catch {} }
