export const FIREBASE_CONFIG = {
  projectId: 'fulow-84be1',
  apiKey: 'AIzaSyAOF7ORh5wrZKn4gL5bJKZ45KFk4RzTu0w'
};

export function isFirebaseConfigured() {
  return Boolean(
    FIREBASE_CONFIG.projectId &&
    FIREBASE_CONFIG.apiKey &&
    !FIREBASE_CONFIG.projectId.startsWith('DEIN-') &&
    !FIREBASE_CONFIG.apiKey.startsWith('DEIN-')
  );
}
