'use strict';

// Source fixtures consume the same explicit donor list as the Python builder.
// Clone nested geometry so a test cannot accidentally mutate the original.
const variants = require('./coating-variants.json');
function expand(records, profiles=false) {
    const result = {...records};
    for (const [id, {source,sha256}] of Object.entries(variants)) {
        if (Object.hasOwn(records,id)) throw Error('duplicate coating '+id);
        if (!Object.hasOwn(records,source)) {
            if (profiles) throw Error('missing donor '+source);
            continue;
        }
        const copy=structuredClone(records[source]);
        if (profiles) Object.assign(copy,{tier:'圣骸',sha256});
        result[id]=copy;
    }
    return result;
}
const profiles=expand(require('./series.json').profiles,true);
module.exports={profiles,variants,expand};
