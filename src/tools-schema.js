// LaserStudio — the tool set shared by the built-in AI agent and the local MCP server.
// Loaded by the main process (require) and by the renderer (<script>), so it stays plain data.
//
// kind: 'read'    → looks only, never changes anything
//       'prepare' → changes app state (job fields, files in the workspace) but never moves the machine
//       'machine' → moves the head or fires the laser: the app always shows a confirmation to the user
(function (root) {
  const obj = (properties = {}, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
  const num = description => ({ type: 'number', description });
  const str = description => ({ type: 'string', description });
  const bool = description => ({ type: 'boolean', description });
  const nums = description => ({ type: 'array', items: { type: 'number' }, description });

  const AGENT_TOOLS = [
    // ------------------------------------------------------------ read
    { name: 'get_status', kind: 'read',
      description: 'Machine connection, GRBL state (Idle/Run/Hold/Alarm), work position, active profile (flatbed or rotary), whether the work zero was set and the frame was run, and the job currently prepared (kind, size, settings, estimated time).',
      input_schema: obj() },
    { name: 'camera_snapshot', kind: 'read',
      description: 'Take a photo with the camera configured in LaserStudio (work area or finished piece). Returns a JPEG image.',
      input_schema: obj() },
    { name: 'list_materials', kind: 'read',
      description: 'Material library: proven speed/power/passes per material and operation (engrave or cut), status (ok/test/bad) and notes. Use these values first.',
      input_schema: obj() },
    { name: 'get_log', kind: 'read',
      description: 'Recent jobs and tests with their settings, duration, result rating and notes.',
      input_schema: obj({ limit: num('Max entries, default 10') }) },
    { name: 'list_files', kind: 'read',
      description: 'List the files in the LaserStudio workspace folder (images, SVG, G-code, notes), or in a sub-folder of it. Also lists the file the user attached in the chat, if any.',
      input_schema: obj({ folder: str('Optional sub-folder of the workspace') }) },
    { name: 'read_text_file', kind: 'read',
      description: 'Read a text file (G-code, SVG, notes, CSV) from the workspace or from an absolute path the user gave. Max 200 KB, longer files are cut.',
      input_schema: obj({ path: str('File name in the workspace, or an absolute path') }, ['path']) },
    { name: 'preview_job', kind: 'read',
      description: 'Picture of the job exactly as it will be burned (orange = laser on), with size and estimated time. Check it after preparing a job, before asking the user to frame.',
      input_schema: obj() },
    { name: 'simulate_job', kind: 'read',
      description: 'Play the prepared job on the user\'s screen: a red laser pointer draws it line by line, like on the machine (the machine does NOT move). Use it to show the user how the job will be made. speed: times faster than real (default 10).',
      input_schema: obj({ speed: { type: 'number', description: 'Playback speed ×, 1–200' } }) },

    // ------------------------------------------------------------ prepare (no motion)
    { name: 'load_image', kind: 'prepare',
      description: 'Load a logo or picture (PNG, JPG, SVG…) into the Job tab as a raster engraving, cropped to its content and centred on the work zero. Source: the file the user attached in the chat (use_attachment) or a path. mode: "dark" burns dark pixels (black logo on white), "light" burns light pixels (white text on a dark background), "color" burns coloured (saturated) pixels and ignores black, white and grey. mirror=true flips left/right: use it when engraving the back of a transparent piece that is read from the front.',
      input_schema: obj({
        use_attachment: bool('Use the image the user attached in the chat'),
        path: str('Image file in the workspace or absolute path'),
        width_mm: num('Width of the design in mm (height follows the aspect ratio unless height_mm is given)'),
        height_mm: num('Height in mm; give only one of width/height to keep the aspect ratio'),
        mode: { type: 'string', enum: ['dark', 'light', 'color'], description: 'What to burn, default dark' },
        threshold: num('Brightness threshold 1-254, default 128 (dark/light modes)'),
        remove_background: bool('Flood-remove the outer background from the image border (icon-style logos on a coloured square)'),
        invert: bool('Invert what is burned'),
        mirror: bool('Mirror left/right'),
      }) },
    { name: 'set_job_settings', kind: 'prepare',
      description: 'Change fields of the job prepared in the Job tab. Any field may be omitted. Does not move or fire anything.',
      input_schema: obj({
        material_id: str('Apply a material from the library (sets speed/power/passes)'),
        speed: num('mm/min'), power: num('percent 0-100'), passes: num('number of passes'),
        width_mm: num('design width'), height_mm: num('design height'),
        mirror: bool('Mirror left/right (image jobs)'),
      }) },
    { name: 'prepare_cut', kind: 'prepare',
      description: 'Prepare a cut-out shape centred on the work zero: rectangle (optionally with rounded corners) or circle. Uses M3 (constant power). To engrave and cut the same piece, engrave first, then prepare and run the cut without moving the piece or the zero.',
      input_schema: obj({
        shape: { type: 'string', enum: ['rect', 'circle'], description: 'rect or circle' },
        width_mm: num('Width (or diameter for a circle)'), height_mm: num('Height (rect only)'),
        corner_radius_mm: num('Rounded corner radius for rect, 0 = square'),
        speed: num('mm/min'), power: num('percent'), passes: num('number of passes'),
      }, ['shape', 'width_mm']) },
    { name: 'prepare_test_grid', kind: 'prepare',
      description: 'Prepare an engraving test grid of small filled squares: rows = speeds (top to bottom), columns = powers (left to right). Use it on any material that is not in the library before the real job.',
      input_schema: obj({ speeds: nums('Speeds in mm/min, one row each'), powers: nums('Powers in percent, one column each'), side_mm: num('Square side, default 8') }, ['speeds', 'powers']) },
    { name: 'prepare_cut_test', kind: 'prepare',
      description: 'Prepare a cut test: one small square per speed, fastest first, at the given power and passes.',
      input_schema: obj({ speeds: nums('Speeds in mm/min'), power: num('percent, default 100'), passes: num('default 1'), side_mm: num('Square side, default 10') }, ['speeds']) },
    { name: 'save_gcode', kind: 'prepare',
      description: 'Save the prepared job as a .nc file in the workspace folder.',
      input_schema: obj({ name: str('File name, e.g. logo_acrylic_50mm.nc') }) },
    { name: 'save_text_file', kind: 'prepare',
      description: 'Write a text file (notes .md/.txt, .csv, .svg, .nc) into the workspace folder. Cannot write outside it.',
      input_schema: obj({ name: str('File name in the workspace'), content: str('File content') }, ['name', 'content']) },
    { name: 'log_result', kind: 'prepare',
      description: 'Record the result of a job or test in the log (the user\'s rule: every test and job is saved with its settings and result). If the last job was started by the assistant and has no result yet, that entry is completed. Optionally update the material in the library with these settings.',
      input_schema: obj({
        title: str('Short title, e.g. "Logo b2HOME on orange acrylic"'),
        material_id: str('Library material id, if any'), material_name: str('Material description'),
        speed: str('mm/min (or the list for a grid)'), power: str('percent (or the list)'), passes: num('passes'),
        rating: { type: 'string', enum: ['ok', 'test', 'bad'], description: 'ok = good, test = needs adjusting, bad = failed' },
        notes: str('What happened, what to change next time'),
        update_material: bool('Also store speed/power/passes/status in the library material'),
      }, ['rating']) },
    { name: 'save_material', kind: 'prepare',
      description: 'Add a new material to the library, or update one (give its id). Use after a successful test so the settings are reused next time.',
      input_schema: obj({
        id: str('Existing material id to update; omit to add a new one'),
        name: str('Material name'), op: { type: 'string', enum: ['engrave', 'cut'], description: 'engrave or cut' },
        speed: num('mm/min'), power: num('percent'), passes: num('passes'),
        status: { type: 'string', enum: ['ok', 'test', 'bad'], description: 'ok/test/bad' }, notes: str('notes'),
      }) },

    // ------------------------------------------------------------ machine (always confirmed by the user in the app)
    { name: 'set_zero', kind: 'machine',
      description: 'Set the work zero (X0 Y0) at the current head position. The user places the head by hand at the centre of the piece first. Jobs are centred on this point. Asks the user to confirm.',
      input_schema: obj() },
    { name: 'jog', kind: 'machine',
      description: 'Move the head by a relative distance, laser off (max 100 mm per axis). +X = right, +Y = towards the back. Asks the user to confirm.',
      input_schema: obj({ dx_mm: num('X distance'), dy_mm: num('Y distance') }) },
    { name: 'go_to_zero', kind: 'machine',
      description: 'Move the head back to the work zero, laser off. Asks the user to confirm.',
      input_schema: obj() },
    { name: 'unlock_alarm', kind: 'machine',
      description: 'Clear a GRBL alarm ($X), e.g. after a limit switch was hit or after a stop. Only after the user has fixed the cause. Asks the user to confirm.',
      input_schema: obj() },
    { name: 'request_frame', kind: 'machine',
      description: 'Run the laser-OFF frame around the prepared job (or test) so the user can check the placement. Required before request_start. Asks the user to confirm.',
      input_schema: obj() },
    { name: 'request_start', kind: 'machine',
      description: 'Start the prepared job or test (laser ON). Only when the user has said to go. Refused if the frame has not been run for this job. The app shows its safety checklist and nothing happens unless the user confirms. Returns as soon as the job starts: then call wait_for_job.',
      input_schema: obj() },
    { name: 'wait_for_job', kind: 'read',
      description: 'Wait until the running job finishes (or the timeout passes) and return the outcome: completed or stopped, duration, progress.',
      input_schema: obj({ timeout_s: num('Max seconds to wait, default 300, max 600. Call again if it is still running.') }) },
    { name: 'stop', kind: 'machine',
      description: 'Emergency stop: feed hold, soft reset, laser off. Always allowed, no confirmation.',
      input_schema: obj() },
  ];

  root.AGENT_TOOLS = AGENT_TOOLS;
  if (typeof module !== 'undefined' && module.exports) module.exports = { AGENT_TOOLS };
})(typeof window !== 'undefined' ? window : globalThis);
