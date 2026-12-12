export const sessionLabel = task => task?.support_mode === 'remote' ? 'Remote' : task?.support_mode === 'onsite' ? 'Onsite' : 'Session type not set';
