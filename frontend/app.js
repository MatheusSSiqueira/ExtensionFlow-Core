const MAX_FILE_MB = 10;
const MAX_FILES = 5;
let uploadController = null;
const uploadedFileKeys = new Set();
let failedStage = null;

document.addEventListener('DOMContentLoaded', () => {
    const consentField = document.getElementById('consentInput');
    const analyzeBtn = document.getElementById('analyzeBtn');
    const documentField = document.getElementById('documentInput');
    const activityField = document.getElementById('activityInput');

    const updateAnalyzeButton = () => {
        analyzeBtn.disabled = !consentField.checked
            || activityField.value.trim().length < 10;
    };

    consentField.addEventListener('change', updateAnalyzeButton);
    activityField.addEventListener('input', updateAnalyzeButton);
    updateAnalyzeButton();

    documentField.addEventListener('change', () => {
        if (failedStage === 'analysis') {
            failedStage = 'upload';
        }
    });
});

async function validateActivity() {
    const inputField = document.getElementById('activityInput');
    const analyzeBtn = document.getElementById('analyzeBtn');
    const documentField = document.getElementById('documentInput');
    const consentField = document.getElementById('consentInput');
    const loadingDiv = document.getElementById('loading');
    const retryBtn = document.getElementById('retryBtn');
    const errorDiv = document.getElementById('errorMessage');
    const documentStatus = document.getElementById('documentStatus');
    const documentProgress = document.getElementById('documentProgress');
    const cancelUploadBtn = document.getElementById('cancelUploadBtn');
    const resultCard = document.getElementById('resultCard');
    const loadingText = document.getElementById('loadingText');
    const activityText = inputField.value.trim();
    const activityId = new URLSearchParams(window.location.search).get('activity_id');
    let currentStage = failedStage === 'analysis' ? 'analysis' : 'upload';

    if (!consentField.checked) {
        showError("Para continuar, confirme o consentimento para o tratamento dos dados.");
        return;
    }

    if (activityText.length < 10) {
        showError("Descreva a atividade com mais detalhes (mínimo 10 caracteres).");
        return;
    }

    if (!activityId) {
        showError("Não foi possível abrir esta atividade. Volte à lista de atividades e tente novamente.");
        return;
    }

    const selectedDocuments = Array.from(documentField.files);
    if (currentStage === 'upload') {
        const documentValidationErrors = validateDocuments(selectedDocuments);
        if (documentValidationErrors.length > 0) {
            showError(documentValidationErrors.join('\n'));
            return;
        }
    }

    // Prepara a tela (Estado de carregamento)
    inputField.disabled = true;
    documentField.disabled = true;
    consentField.disabled = true;
    analyzeBtn.disabled = true;
    analyzeBtn.textContent = 'Analisando...';
    retryBtn.disabled = true;
    errorDiv.classList.add('hidden');
    resultCard.classList.add('hidden');
    loadingDiv.classList.remove('hidden');
    loadingDiv.setAttribute('aria-busy', 'true');

    try {
        if (currentStage === 'upload') {
            const fileKeys = await Promise.all(
                selectedDocuments.map(file => getFileKey(file, activityId))
            );
            const pendingDocuments = selectedDocuments.filter((file, index) =>
                !uploadedFileKeys.has(fileKeys[index])
            );

            if (pendingDocuments.length > 0) {
                documentProgress.value = 0;
                documentProgress.classList.remove('hidden');
                cancelUploadBtn.classList.remove('hidden');
                loadingText.textContent = 'Enviando documentos…';
                documentStatus.textContent = `Enviando ${pendingDocuments.length} documento(s)...`;
                await uploadDocuments(
                    pendingDocuments,
                    activityId,
                    selectedDocuments.length - pendingDocuments.length,
                    selectedDocuments.length
                );
                documentStatus.textContent = `${selectedDocuments.length} documento(s) enviado(s) com sucesso.`;
            } else if (selectedDocuments.length > 0) {
                documentStatus.textContent = 'Todos os documentos selecionados já foram enviados com sucesso.';
            }
        }

        currentStage = 'analysis';
        loadingText.textContent = 'Analisando a atividade…';
        const response = await fetch('/api/v1/compliance/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                activity_id: activityId,
                activity_description: activityText
            })
        });

        const responseText = await response.text();
        let data;
        try {
            data = responseText ? JSON.parse(responseText) : null;
        } catch (parseError) {
            console.error('Resposta inválida do servidor:', parseError);
            throw createRequestError(response.status, currentStage);
        }

        if (!response.ok) {
            console.error('Erro retornado pelo servidor:', {
                status: response.status,
                detail: data?.detail || responseText
            });
            throw createRequestError(response.status, currentStage);
        }

        renderResult(data);
        failedStage = null;

    } catch (error) {
        if (error.name === 'AbortError') {
            failedStage = 'upload';
            documentField.value = '';
            documentStatus.textContent = 'Envio cancelado. Selecione os documentos novamente para tentar.';
            showError("O envio dos documentos foi cancelado.");
            retryBtn.textContent = 'Tentar enviar os documentos novamente';
        } else {
            failedStage = currentStage;
            console.error('Falha na etapa de processamento:', error);
            showError(getErrorMessage(error));
            retryBtn.textContent = failedStage === 'upload'
                ? 'Tentar enviar os documentos novamente'
                : 'Tentar a análise novamente';
        }
    } finally {
        // Restaura a tela
        inputField.disabled = false;
        documentField.disabled = false;
        consentField.disabled = false;
        analyzeBtn.disabled = !consentField.checked || inputField.value.trim().length < 10;
        analyzeBtn.textContent = 'Analisar atividade';
        retryBtn.disabled = false;
        cancelUploadBtn.classList.add('hidden');
        documentProgress.classList.add('hidden');
        loadingDiv.classList.add('hidden');
        loadingDiv.setAttribute('aria-busy', 'false');
        uploadController = null;
    }
}

function createRequestError(status, stage) {
    const error = new Error(getHttpErrorMessage(status));
    error.status = status;
    error.stage = stage;
    error.userMessage = getHttpErrorMessage(status);
    return error;
}

function createUploadError(status, file, sentCount, totalCount) {
    const error = createRequestError(status, 'upload');
    const remainingCount = totalCount - sentCount;
    error.userMessage =
        `${file.name}: ${getHttpErrorMessage(status)} ` +
        `Enviados: ${sentCount}. Faltam: ${remainingCount}.`;
    return error;
}

function getHttpErrorMessage(status) {
    if (status === 400 || status === 422) {
        return 'Verifique os dados enviados e tente novamente.';
    }
    if (status === 401 || status === 403) {
        return 'Sua sessão expirou. Entre novamente.';
    }
    if (status === 413) {
        return 'O arquivo é grande demais.';
    }
    if (status === 429) {
        return 'Muitas tentativas. Aguarde um instante.';
    }
    if (status >= 500 && status <= 599) {
        return 'O serviço está indisponível. Tente novamente em alguns minutos.';
    }
    return 'Não foi possível concluir a solicitação. Tente novamente.';
}

function getNetworkErrorMessage() {
    return 'O serviço está indisponível. Tente novamente em alguns minutos.';
}

function getErrorMessage(error) {
    if (error.userMessage) {
        return error.userMessage;
    }
    if (error instanceof TypeError) {
        return getNetworkErrorMessage();
    }
    return 'Não foi possível concluir a solicitação. Tente novamente.';
}

function showError(message) {
    const errorDiv = document.getElementById('errorMessage');
    const errorText = document.getElementById('errorText');

    errorText.textContent = message;
    errorDiv.setAttribute('tabindex', '-1');
    errorDiv.classList.remove('hidden');
    errorDiv.focus();
}

function validateDocuments(documents) {
    const maxFileBytes = MAX_FILE_MB * 1024 * 1024;
    const acceptedExtensions = ['.pdf', '.docx', '.txt'];
    const errors = [];

    documents.forEach(file => {
        const lowerCaseName = file.name.toLowerCase();
        const hasAcceptedExtension = acceptedExtensions.some(extension =>
            lowerCaseName.endsWith(extension)
        );

        if (!hasAcceptedExtension) {
            errors.push(`${file.name}: formato não aceito. Use PDF, DOCX ou TXT.`);
        } else if (file.size > maxFileBytes) {
            errors.push(`${file.name}: tamanho acima do limite de ${MAX_FILE_MB} MB.`);
        }
    });

    if (documents.length > MAX_FILES) {
        documents.slice(MAX_FILES).forEach(file => {
            errors.push(`${file.name}: quantidade excede o limite de ${MAX_FILES} arquivos.`);
        });
    }

    return errors;
}

function cancelUpload() {
    if (uploadController) {
        uploadController.abort();
    }
}

async function uploadDocuments(documents, activityId, sentCount, totalCount) {
    uploadController = new AbortController();

    for (const [index, file] of documents.entries()) {
        const formData = new FormData();
        formData.append('activity_id', activityId);
        formData.append('file', file);

        let response;
        try {
            response = await fetch('/api/v1/documents/upload', {
                method: 'POST',
                body: formData,
                signal: uploadController.signal
            });
        } catch (error) {
            if (error.name === 'AbortError') {
                throw error;
            }
            throw createUploadError(0, file, sentCount + index, totalCount);
        }

        if (!response.ok) {
            let responseText = '';
            try {
                responseText = await response.text();
            } catch (readError) {
                console.error('Não foi possível ler a resposta do servidor:', readError);
            }
            console.error('Erro retornado pelo servidor:', {
                status: response.status,
                detail: responseText
            });
            throw createUploadError(
                response.status,
                file,
                sentCount + index,
                totalCount
            );
        }

        uploadedFileKeys.add(await getFileKey(file, activityId));
        document.getElementById('documentStatus').textContent =
            `${sentCount + index + 1} de ${totalCount} documento(s) enviado(s)...`;
        document.getElementById('documentProgress').value =
            ((sentCount + index + 1) / totalCount) * 100;
    }

    uploadController = null;
}

async function getFileKey(file, activityId) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
        const content = await file.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', content);
        const hash = Array.from(new Uint8Array(digest))
            .map(byte => byte.toString(16).padStart(2, '0'))
            .join('');
        return `${activityId}:${hash}`;
    }

    return `${activityId}:${file.name}:${file.size}:${file.lastModified}`;
}

function renderResult(data) {
    const resultCard = document.getElementById('resultCard');
    const resultAnnouncement = document.getElementById('resultAnnouncement');
    const badge = document.getElementById('statusBadge');
    const missingBlock = document.getElementById('missingBlock');
    const emptyResultMessage = document.getElementById('emptyResultMessage');
    const emptyResultAction = document.getElementById('emptyResultAction');

    const hasRequiredResultData = data
        && typeof data.status_message === 'string'
        && typeof data.status === 'string'
        && typeof data.justification === 'string'
        && Array.isArray(data.applicable_requirements)
        && Array.isArray(data.sources);

    if (!hasRequiredResultData) {
        const error = new Error('Resposta inválida');
        error.kind = 'invalid-response';
        error.userMessage = 'Recebemos uma resposta inesperada. Tente novamente.';
        throw error;
    }

    resultCard.classList.remove('hidden');

    const hasResultDetails = data.justification.trim().length > 0
        || data.applicable_requirements.length > 0
        || data.sources.length > 0;
    emptyResultMessage.classList.toggle('hidden', hasResultDetails);
    emptyResultAction.classList.toggle('hidden', hasResultDetails);
    emptyResultAction.onclick = () => document.getElementById('activityInput').focus();

    // Configurar Título e Badge
    document.getElementById('statusMessage').innerText = hasResultDetails
        ? data.status_message
        : 'Não encontramos requisitos para esta atividade.';
    emptyResultMessage.innerText = 'Não encontramos requisitos para esta atividade.';
    
    badge.innerText = getStatusLabel(data.status);
    badge.style.backgroundColor = getStatusColor(data.status);

    // Justificativa
    document.getElementById('justificationText').innerText = data.justification;

    // Pendências (Só exibe se existirem)
    if (data.missing_requirements && data.missing_requirements.length > 0) {
        missingBlock.classList.remove('hidden');
        populateList('missingList', data.missing_requirements);
    } else {
        missingBlock.classList.add('hidden');
    }

    // 4. Requisitos e Fontes
    populateList('requirementsList', data.applicable_requirements);
    populateList('sourcesList', data.sources);

    resultAnnouncement.textContent = 'Análise concluída. Resultado disponível abaixo.';
    resultCard.focus();
}

function populateList(elementId, items) {
    const ul = document.getElementById(elementId);
    ul.innerHTML = '';
    if (items && items.length > 0) {
        items.forEach(item => {
            const li = document.createElement('li');
            li.textContent = item;
            ul.appendChild(li);
        });
    } else {
        ul.innerHTML = elementId === 'requirementsList'
            ? '<li>Nenhum requisito adicional foi identificado.</li>'
            : '<li>Nenhuma fonte foi retornada.</li>';
    }
}

function getStatusColor(status) {
    switch(status) {
        case 'conforme': return 'var(--status-conforme)';
        case 'pendente': return '#a34700';
        case 'inconsistente': return 'var(--status-inconsistente)';
        default: return '#666';
    }
}

function getStatusLabel(status) {
    switch(status) {
        case 'conforme': return '✓ Conforme';
        case 'pendente': return '⚠ Pendente';
        case 'inconsistente': return '✕ Inconsistente';
        default: return `Status: ${status}`;
    }
}