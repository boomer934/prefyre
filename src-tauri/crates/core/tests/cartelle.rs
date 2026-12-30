//! Cartelle recenti cancellate: non si propongono, ma restano scritte.
use plancia_core::appsettings;
use plancia_core::catalog::Dirs;
use plancia_core::service::Core;
use plancia_core::types::AppSettings;
use std::sync::Arc;

#[test]
fn una_cartella_cancellata_non_si_propone_e_non_si_perde() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = Dirs {
        home: dir.path().into(),
        data: dir.path().join("dati"),
    };
    let here = dir.path().join("lavoro");
    std::fs::create_dir_all(&here).unwrap();
    let here = here.to_str().unwrap().to_string();
    let gone = dir.path().join("cancellata").to_str().unwrap().to_string();
    let saved = AppSettings {
        recent_folders: vec![gone.clone(), here.clone()],
        ..Default::default()
    };
    appsettings::save(&dirs.data, &saved).unwrap();
    let core = Core::new(dirs.clone(), None, Arc::new(|_| {}));

    let shown = core.shown_settings();
    assert_eq!(shown.recent_folders, [here.as_str()]);
    // la pagina rimanda ciò che vede: nel file non si perde nulla
    core.save_settings(&shown).unwrap();
    assert_eq!(appsettings::load(&dirs.data).recent_folders, [gone, here]);
}
