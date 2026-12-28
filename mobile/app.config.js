/* global __dirname */
const fs = require('fs');
const path = require('path');

// app.json holds the settings. This file only adds what depends on the machine
// doing the build: Android push notifications need Firebase's
// google-services.json, which is supplied either as an EAS file variable
// (GOOGLE_SERVICES_JSON) or as a file placed next to this one. Without it the
// app still builds and runs; it just cannot receive push notifications on Android.
module.exports = ({ config }) => {
  const local = path.join(__dirname, 'google-services.json');
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || (fs.existsSync(local) ? './google-services.json' : undefined);
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
  };
};
