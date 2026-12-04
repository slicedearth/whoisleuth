declare global {
  const __WHOISLEUTH_VERSION__: string;
  const __WHOISLEUTH_BUILD_REVISION__: string;
  namespace App {
    interface PageState {
      returnToBulkResults?: true;
    }
  }
}
export {};
