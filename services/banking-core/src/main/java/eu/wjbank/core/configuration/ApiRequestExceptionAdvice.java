package eu.wjbank.core.configuration;

import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Return a sanitized 400 for a syntactically valid object incompatible with a typed DTO. */
@RestControllerAdvice(basePackages="eu.wjbank.core")
public final class ApiRequestExceptionAdvice {
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String,String>> invalidBody(){
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                .body(Map.of("code","INVALID_JSON"));
    }
}
