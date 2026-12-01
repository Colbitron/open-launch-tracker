// SvelteKit's own types for this app. See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {
    /**
     * What a history step holds besides its address
     * (https://svelte.dev/docs/kit/shallow-routing).
     */
    interface PageState {
      /**
       * A step the Missions page made by changing its view, named so that
       * the page can give that step back its scroll
       * (src/lib/missions-page/MissionsBrowser.svelte).
       */
      missionsStep?: string;
    }
  }
}

export {};
