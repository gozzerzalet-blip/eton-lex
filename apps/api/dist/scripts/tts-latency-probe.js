import { synthesize } from '../modules/hermes/tts.js';
const args = process.argv.slice(2);
const parallel = args[0] === '--parallel';
const texts = (parallel ? args.slice(1) : args).length
    ? parallel
        ? args.slice(1)
        : args
    : [
        'Hola, soy Hermes. Vamos a empezar la clase de hoy.',
        'La posesión es un poder de hecho que una persona ejerce sobre una cosa, de forma directa e inmediata.',
        'No necesitas ser dueño para poseer: basta con tener la cosa bajo tu control y actuar como si fuera tuya.',
        'El consentimiento es la manifestación de voluntad de una persona capaz, hecha sin violencia, sin dolo y sin error.',
    ];
const started = Date.now();
const run = async (text, index) => {
    const start = Date.now();
    try {
        const audio = await synthesize(text);
        const row = {
            index,
            chars: text.length,
            ms: Date.now() - start,
            doneAt: Date.now() - started,
            bytes: audio?.audio.length ?? 0,
        };
        console.log(JSON.stringify(row));
    }
    catch (error) {
        console.log(JSON.stringify({ index, chars: text.length, ms: Date.now() - start, error: error.message }));
    }
};
if (parallel) {
    await Promise.all(texts.map((text, index) => run(text, index)));
    console.log(JSON.stringify({ totalMs: Date.now() - started, mode: 'parallel' }));
}
else {
    for (const [index, text] of texts.entries())
        await run(text, index);
    console.log(JSON.stringify({ totalMs: Date.now() - started, mode: 'serial' }));
}
//# sourceMappingURL=tts-latency-probe.js.map