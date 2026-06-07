export interface GovernanceResult {
    status: 'compliant' | 'redacted' | 'rejected';
    flags: string[];
    redactedFields: string[];
    sanitizedPayload: any;
}

export const applyGovernanceHarness = (payload: any): GovernanceResult => {
    const flags: Set<string> = new Set();
    const redactedFields: string[] = [];
    
    // Basic PII regex patterns
    const ssnRegex = /\b\d{3}[-.]?\d{2}[-.]?\d{4}\b/g;
    const ccRegex = /\b(?:\d[ -]*?){13,16}\b/g;

    const sanitize = (obj: any, path: string = ''): any => {
        if (typeof obj === 'string') {
            let sanitized = obj;
            
            if (ssnRegex.test(sanitized)) {
                sanitized = sanitized.replace(ssnRegex, '[REDACTED_SSN]');
                flags.add('PII_SSN');
                redactedFields.push(path);
            }
            
            if (ccRegex.test(sanitized)) {
                sanitized = sanitized.replace(ccRegex, '[REDACTED_CC]');
                flags.add('PII_CC');
                redactedFields.push(path);
            }
            
            return sanitized;
        } else if (Array.isArray(obj)) {
            return obj.map((item, index) => sanitize(item, `${path}[${index}]`));
        } else if (obj !== null && typeof obj === 'object') {
            const newObj: any = {};
            for (const [key, value] of Object.entries(obj)) {
                newObj[key] = sanitize(value, path ? `${path}.${key}` : key);
            }
            return newObj;
        }
        return obj;
    };

    const sanitizedPayload = sanitize(payload);

    return {
        status: flags.size > 0 ? 'redacted' : 'compliant',
        flags: Array.from(flags),
        redactedFields,
        sanitizedPayload
    };
};
