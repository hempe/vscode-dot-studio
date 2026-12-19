import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import { ResxError, ResxProblem } from './resxDocument';

/** A problem of the .resx reader (or an edit) in the user's language */
function sentence(problem: ResxProblem): string {
    switch (problem.code) {
        case 'missing': return t('Line {0}, column {1}: {2} is missing.', problem.line, problem.column, problem.marker);
        case 'badEndTag': return t('Line {0}, column {1}: an end tag without a valid name.', problem.line, problem.column);
        case 'unexpectedEndTag': return t('Line {0}, column {1}: </{2}> does not close the open element.', problem.line, problem.column, problem.name);
        case 'badTag': return t('Line {0}, column {1}: a tag without a valid name.', problem.line, problem.column);
        case 'unclosedTag': return t('Line {0}, column {1}: the tag is not closed.', problem.line, problem.column);
        case 'badAttribute': return t('Line {0}, column {1}: an attribute without a valid name.', problem.line, problem.column);
        case 'equalsExpected': return t('Line {0}, column {1}: = expected after the attribute name.', problem.line, problem.column);
        case 'quoteExpected': return t('Line {0}, column {1}: the attribute value must be in quotes.', problem.line, problem.column);
        case 'unclosedAttribute': return t('Line {0}, column {1}: the attribute value is not closed.', problem.line, problem.column);
        case 'notClosed': return t('Line {0}, column {1}: <{2}> is not closed.', problem.line, problem.column, problem.name);
        case 'noResource': return t('No resource named {0}.', problem.name);
        case 'notString': return t('{0} is not a string.', problem.name);
        case 'noRoot': return t('Not a .resx file: <root> is missing.');
    }
}

/** Why a .resx could not be read or edited: the reader's problems as sentences, other errors with their own message */
export function resxErrorReason(error: unknown): string {
    return error instanceof ResxError ? sentence(error.problem) : errorReason(error);
}
