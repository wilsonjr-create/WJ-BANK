package eu.wjbank.core.configuration;

import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Dedicated bounded JSON decoder for the API perimeter. The framework mapper
 * is not the first line of defence: malformed documents never reach a handler
 * or cause a servlet error dispatch. The original bytes remain untouched.
 */
public final class StrictJsonBoundary {
    private StrictJsonBoundary(){}
    private static final JsonMapper MAPPER=JsonMapper.builder(
        JsonFactory.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .streamReadConstraints(StreamReadConstraints.builder()
                    .maxNestingDepth(24)
                    .maxNameLength(128)
                    .maxStringLength(4096)
                    .maxNumberLength(32)
                    .build())
            .build())
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
        .build();

    public static boolean validObject(String document){
        if(document==null||document.isBlank())return false;
        try{
            var node=MAPPER.readTree(document);
            // Current banking DTOs are JSON objects; no primitive/array/null endpoint contract.
            return node!=null&&node.isObject();
        }catch(JacksonException invalid){
            // Parser errors can contain snippets of request bodies: do not log them.
            return false;
        }
    }
}
