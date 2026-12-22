"use client";
import {createTransferPendingStore} from "./banking-model";
// Session storage is tab-local; deliberately no localStorage, credentials or cookie access.
export const pendingTransfers=createTransferPendingStore(()=>typeof window==="undefined"?null:window.sessionStorage);
