declare global {
  const __WHOISLEUTH_VERSION__: string;
  const __WHOISLEUTH_BUILD_REVISION__: string;
  namespace App {
    interface PageState {
      reading?: [number,number];
      returnToBulkResults?: true;
      /** The Domain controls nameserver preview to restore on history return. */
      nameserverDependency?: { nameserver: string; domain?: string };
    }
  }
}
export {};
