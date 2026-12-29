import english from './en-US.json' with {type: 'json'};
import type {LanguagePack} from './core';

export function languageExample(): LanguagePack {
    return {
        schemaVersion: 1,
        id: 'de-DE',
        name: 'German',
        nativeName: 'Deutsch',
        direction: 'ltr',
        messages: {
            'Settings': 'Einstellungen',
            'Save': 'Speichern',
            'Interface language': 'Oberflächensprache',
            'Project overview': 'Projektübersicht',
            'Delete {0}': '{0} löschen',
        },
    };
}

/** English keys and English seed values let authors translate without knowing Chinese. */
export function languageTemplate(): LanguagePack {
    return {
        schemaVersion: 1,
        id: 'xx-CUSTOM',
        name: 'Custom language',
        nativeName: 'My language',
        direction: 'ltr',
        messages: {...english.messages}
    };
}
