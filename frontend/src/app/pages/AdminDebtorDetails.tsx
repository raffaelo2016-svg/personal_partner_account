import { CaseChat } from '../inbox/ClientChats';
import { Link, useParams } from 'react-router';
import {
  Calendar,
  FileText,
  File as FileIcon,
  Image as ImageIcon,
  ExternalLink,
  User,
  CreditCard,
  Building,
  DollarSign,
  Plus,
  Download,
  Edit2,
  Save,
  X,
  Loader2,
  BarChart3,
  Trash2,
  Upload,
  FileSpreadsheet,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useAdminClient,
  useRetryAdminClientBitrix,
  useSetClientArbitrationManager,
  useUpdateAdminClient,
} from '@/app/hooks/useClients';
import { useArbitrationManagers } from '@/app/hooks/useArbitrationManagers';
import { useMe } from '@/app/hooks/useAuth';
import { useClientTaskFiles } from '../hooks/useTasks';
import { DownloadTaskFileButton } from '../components/DownloadTaskFileButton';
import { formatDate, formatDateShort } from '@/app/utils/formatDate';
import { getApiErrorMessage } from '@/app/utils/apiError';
import { useTimezone } from '@/app/contexts/TimezoneContext';
import { ALLOWED_FILE_EXTENSIONS, FILE_FORMATS_LABEL, FILE_SIZE_LIMITS_LABEL, formatFileSize, partitionFiles } from '@/app/utils/files';
import { isFileValidationError } from '@/app/utils/uploadQueue';
import { describeFailedUploads } from '@/app/utils/uploadErrors';
import { useBulkUpload } from '@/app/hooks/useBulkUpload';
import UploadProgressBanner from '../components/UploadProgressBanner';
import UploadPendingList from '../components/UploadPendingList';
import { fetchClientFiles, retryFileBitrix, uploadFile, type UploadedFileResponse } from '../api/upload';
import { toast } from 'sonner';
import apiClient from '../api/client';
import CaseArbitrLink from '../components/CaseArbitrLink';
import CaseNumberCard from '../components/CaseNumberCard';
import { captureError } from '@/app/sentry';
import CustomSelect from '../components/ui/CustomSelect';
import DateInput from '../components/ui/DateInput';
import BitrixSyncStatus from '../components/BitrixSyncStatus';
import DocumentDeleteButton from '../components/DocumentDeleteButton';
import ClientVerificationBlock from '../components/ClientVerificationBlock';
import AdminClientEditModal from '../components/AdminClientEditModal';
import StatusStageChip from '../components/StatusStageChip';
import {
  getStatusBadgeClass,
  getStatusCommentLabel,
  getStatusLabel,
  resolveStatusCatalog,
  type ClientStatus,
} from '../data/clientStatuses';
import { useAdminClientStatuses } from '../hooks/useAdminClientStatuses';

const DOC_TYPE_LABELS: Record<string, string> = {
  passport: 'Паспорт',
  snils: 'СНИЛС',
  inn_certificate: 'Свидетельство ИНН',
  children_birth_cert: 'Свидетельство о рождении детей',
  marriage_cert: 'Свидетельство о браке/расторжении',
  employment_history: 'Справка о трудовой деятельности',
  pension_account: 'Справка о лицевом счёте ПФ',
  tax_registry: 'Выписка ЕГРН',
  no_ip_status: 'Справка об отсутствии ИП',
  ndfl_2: 'Справки 2-НДФЛ',
  tax_debt: 'Справка об исполнении обязанностей по налогам',
  credit_debt: 'Справка о задолженности по кредитам',
  credit_agreements: 'Копии кредитных договоров',
  court_fee: 'Квитанция госпошлины',
  criminal_record: 'Справка о судимости',
  deposit_payment: 'Квитанция на депозит',
  generated_application: 'Заявление в суд',
  generated_creditors: 'Список кредиторов и должников',
  generated_inventory: 'Опись имущества',
  uritech_review: 'На проверку от ЮРИТЕХ',
  other: 'Прочее',
};

function getFileIcon(mimeType: string) {
  if (mimeType.startsWith('image/')) return ImageIcon;
  if (mimeType === 'application/pdf') return FileText;
  if (
    mimeType === 'application/vnd.ms-excel' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return FileSpreadsheet;
  }
  return FileIcon;
}

function parseFio(fullName: string) {
  const parts = fullName.trim().split(/\s+/);
  return {
    lastName: parts[0] ?? '',
    firstName: parts[1] ?? '',
    middleName: parts.slice(2).join(' '),
  };
}

export default function AdminDebtorDetails() {
  const tz = useTimezone();
  const { id } = useParams();
  const { data: client, isLoading } = useAdminClient(id!);
  const { data: arbitrationManagers } = useArbitrationManagers();
  const { data: me } = useMe();
  const canVerify = me?.role === 'super_admin' || !!me?.can_verify_clients;
  const canEditClientData = me?.role === 'super_admin';
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const updateClient = useUpdateAdminClient();

  const setClientManager = useSetClientArbitrationManager();

  // Справочник АУ: пустое значение — «Не назначен». Если управляющего убрали
  // в архив, его имя остаётся среди вариантов с пометкой, чтобы карточка
  // не выглядела пустой из-за скрытой записи.
  const arbitrationManagerOptions = useMemo(() => {
    const options = (arbitrationManagers ?? []).map((manager) => ({
      value: manager.id,
      label: manager.full_name,
    }));
    const assignedId = client?.arbitration_manager_id ?? null;
    if (assignedId && !options.some((option) => option.value === assignedId)) {
      options.unshift({
        value: assignedId,
        label: `${client?.arbitration_manager_name ?? 'Управляющий'} (в архиве)`,
      });
    }
    return [{ value: '', label: 'Не назначен' }, ...options];
  }, [arbitrationManagers, client?.arbitration_manager_id, client?.arbitration_manager_name]);

  const selectedArbitrationManager = useMemo(
    () => (arbitrationManagers ?? []).find((manager) => manager.id === client?.arbitration_manager_id) ?? null,
    [arbitrationManagers, client?.arbitration_manager_id],
  );

  const handleArbitrationManagerChange = (value: string) => {
    const managerId = value || null;
    if (!id || managerId === (client?.arbitration_manager_id ?? null)) return;
    setClientManager.mutate(
      { clientId: id, managerId },
      {
        onSuccess: () =>
          toast.success(managerId ? 'Арбитражный управляющий назначен' : 'Назначение управляющего снято'),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Не удалось сохранить управляющего')),
      },
    );
  };

  const retryClientBitrix = useRetryAdminClientBitrix();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const upload = useBulkUpload<File>(
    (file, onPercent) => uploadFile(file, id!, 'uritech_review', onPercent),
    {
      onFinished: () => {
        queryClient.invalidateQueries({ queryKey: ['adminClientFiles', id] });
      },
    },
  );
  const retryFileMutation = useMutation({
    mutationFn: retryFileBitrix,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminClientFiles', id] });
      queryClient.invalidateQueries({ queryKey: ['bitrixAttention'] });
      queryClient.invalidateQueries({ queryKey: ['adminBitrixAttentionCount'] });
      toast.success('Документ снова поставлен в очередь Битрикс24');
    },
    onError: () => toast.error('Не удалось повторить отправку документа'),
  });

  const [showStatusChange, setShowStatusChange] = useState(false);
  const [newStatus, setNewStatus] = useState('');
  const [statusComment, setStatusComment] = useState('');
  const [isEditingBankruptcyDate, setIsEditingBankruptcyDate] = useState(false);
  const { data: remoteStatusCatalog } = useAdminClientStatuses();
  const statusCatalog = useMemo(
    () => resolveStatusCatalog(remoteStatusCatalog),
    [remoteStatusCatalog],
  );
  const [tempBankruptcyDate, setTempBankruptcyDate] = useState('');

  const { data: feesData } = useQuery({
    queryKey: ['adminClientFees', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`/admin/clients/${id}/fees`, { params: { page_size: 50 } });
      return data;
    },
    enabled: !!id,
  });
  const clientFees = feesData?.items ?? [];

  const { data: clientTaskFiles = [] } = useClientTaskFiles(id);
  const { data: clientFiles = [], isLoading: isFilesLoading } = useQuery({
    queryKey: ['adminClientFiles', id],
    queryFn: () => fetchClientFiles(id!),
    enabled: !!id,
  });

  const bankruptcyDate = client?.court_procedure_date ?? '';

  const handleUploadForPartner = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = event.target.files;
    if (!selectedFiles || selectedFiles.length === 0 || !id) return;

    const { valid, invalidFormat, tooLarge } = partitionFiles(selectedFiles);
    if (invalidFormat.length > 0) {
      toast.error(`Недопустимый формат: ${invalidFormat.join(', ')}. Форматы: ${FILE_FORMATS_LABEL}`);
    }
    if (tooLarge.length > 0) {
      toast.error(`Превышен допустимый размер: ${tooLarge.join(', ')}. ${FILE_SIZE_LIMITS_LABEL}.`);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (valid.length === 0) return;

    const result = await upload.start(valid);
    if (!result || result.failed.length === 0) return;

    result.failed.forEach(({ item, error }) => {
      captureError(error, { context: 'admin_partner_document_upload', fileName: item.name });
    });
    if (result.failed.some(({ error }) => isFileValidationError(error))) {
      toast.error('Один из файлов не подошёл по формату или размеру');
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    );
  }

  if (!client) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-gray-500">
        <p className="text-lg">Клиент не найден</p>
        <Link to="/admin/clients" className="mt-4 text-blue-600 hover:underline">
          Вернуться к списку
        </Link>
      </div>
    );
  }

  const fio = parseFio(client.full_name);
  const statusLabel = getStatusLabel(client.status);
  const statusColor = getStatusBadgeClass(client.status, true);

  // Показываем все статусы по этапам: последовательность не обязательна,
  // админ выбирает тот, в котором дело находится на самом деле.
  const stageTones: Record<string, 'blue' | 'purple' | 'teal' | 'amber' | 'red'> = {
    before_court: 'blue',
    court: 'purple',
    restructuring: 'teal',
    realization: 'amber',
    completed: 'red',
  };
  const statusGroups = statusCatalog.stages
    .map((stage) => ({
      label: stage.label,
      tone: stageTones[stage.value] ?? 'gray',
      options: statusCatalog.statuses
        .filter((status) => status.stage === stage.value && status.value !== client.status)
        .map((status) => ({ value: status.value, label: status.label })),
    }))
    .filter((group) => group.options.length > 0);
  const selectedStatusEntry = statusCatalog.statuses.find((status) => status.value === newStatus);
  const commentRequired = selectedStatusEntry?.comment_required ?? false;
  const canSaveStatus =
    Boolean(newStatus) &&
    newStatus !== client.status &&
    (!commentRequired || statusComment.trim().length > 0);
  const generatedDocumentCount = new Set(
    clientFiles
      .map((file) => file.document_type)
      .filter((type) => ['generated_application', 'generated_creditors', 'generated_inventory'].includes(type)),
  ).size;

  const handleStatusChange = () => {
    if (!newStatus || newStatus === client.status) return;
    if (commentRequired && !statusComment.trim()) return;
    updateClient.mutate(
      {
        id: client.id,
        data: {
          status: newStatus as ClientStatus,
          comment: statusComment.trim() || undefined,
        },
      },
      {
        onSuccess: () => {
          toast.success(`Статус изменён на «${getStatusLabel(newStatus)}»`);
          setShowStatusChange(false);
          setNewStatus('');
          setStatusComment('');
        },
        onError: () => toast.error('Не удалось изменить статус'),
      },
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-semibold text-gray-900">
                {client.full_name.toUpperCase()}
              </h1>
              <span className="inline-flex flex-wrap items-center gap-2">
                <StatusStageChip status={client.status} />
                <span className={`inline-flex items-center rounded-full border px-3 py-1 text-sm font-medium ${statusColor}`}>
                  {statusLabel}
                </span>
              </span>
            </div>
            <p className="text-gray-600">ID: {client.id}</p>
            <Link className="text-sm text-blue-700 hover:underline" to={'/admin/individuals?case=' + client.id}>
              Подключить кабинет физического лица
            </Link>
            <CaseChat key={client.id} client={client.id}/>
          </div>
          {canEditClientData ? (
            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
            >
              <Edit2 className="h-4 w-4" />
              Редактировать данные
            </button>
          ) : null}
        </div>
      </div>

      <ClientVerificationBlock client={client} canVerify={canVerify} />

      {/* Quick Info */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <Calendar className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-gray-600">Дата создания</p>
              <p className="font-semibold text-gray-900">{formatDate(client.created_at, tz)}</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
              <Building className="w-5 h-5 text-purple-600" />
            </div>
            <div>
              <p className="text-sm text-gray-600">Партнер</p>
              {client.partner_name ? (
                <Link
                  to={`/admin/partners/${client.partner_id}`}
                  className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  {client.partner_name}
                </Link>
              ) : (
                <p className="font-semibold text-gray-900">—</p>
              )}
            </div>
          </div>
        </div>

        <CaseNumberCard
          value={client.case_number}
          onSave={async (caseNumber) => {
            await new Promise<void>((resolve, reject) => {
              updateClient.mutate(
                { id: client.id, data: { case_number: caseNumber } },
                {
                  onSuccess: () => {
                    toast.success(caseNumber ? 'Номер дела сохранён' : 'Номер дела удалён');
                    resolve();
                  },
                  onError: () => reject(new Error('case_number_update_failed')),
                },
              );
            });
          }}
        />
      </div>

      {client.type === 'before_court' && (
        <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-sm">
          <div className="flex flex-col gap-5 bg-gradient-to-r from-indigo-50 to-blue-50 p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                <FileText className="h-6 w-6" />
              </span>
              <div>
                <p className="text-sm font-medium text-indigo-700">
                  {client.document_preparation_mode === 'uritech'
                    ? 'Документы готовит ЮРИТЕХ'
                    : 'Партнёр формирует документы самостоятельно'}
                </p>
                <h2 className="mt-1 text-xl font-semibold text-gray-950">Документы для подачи в суд</h2>
                <p className="mt-1 text-sm text-gray-600">
                  {client.document_preparation_mode === 'uritech'
                    ? client.status === 'documents_collection'
                      ? 'Партнёр ещё не передал карточку на подготовку.'
                      : `Сформировано и сохранено ${generatedDocumentCount} из 3 документов.`
                    : 'Анкета и формирование документов доступны партнёру в его кабинете.'}
                </p>
              </div>
            </div>
            {client.document_preparation_mode === 'uritech' && client.status !== 'documents_collection' ? (
              <Link
                to={`/admin/clients/${client.id}/documents`}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                {generatedDocumentCount > 0 ? 'Продолжить подготовку' : 'Заполнить анкету'}
                <ExternalLink className="h-4 w-4" />
              </Link>
            ) : null}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          {/* Основная информация */}
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
              <User className="w-5 h-5" />
              Основная информация
            </h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-gray-600 mb-1">Фамилия</p>
                <p className="text-gray-900 font-medium">{fio.lastName || '—'}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Имя</p>
                <p className="text-gray-900 font-medium">{fio.firstName || '—'}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Отчество</p>
                <p className="text-gray-900 font-medium">{fio.middleName || '—'}</p>
              </div>
              {client.date_of_birth && (
                <div>
                  <p className="text-sm text-gray-600 mb-1">Дата рождения</p>
                  <p className="text-gray-900">{formatDate(client.date_of_birth, tz)}</p>
                </div>
              )}
              <div>
                <p className="text-sm text-gray-600 mb-1">Телефон</p>
                <p className="text-gray-900">{client.phone || '—'}</p>
              </div>
              {client.email && (
                <div>
                  <p className="text-sm text-gray-600 mb-1">Email</p>
                  <a href={`mailto:${client.email}`} className="text-blue-600 hover:underline text-sm">
                    {client.email}
                  </a>
                </div>
              )}
              <div>
                <p className="text-sm text-gray-600 mb-1">Регион</p>
                <p className="text-gray-900">{client.region || '—'}</p>
              </div>
              {client.inn && (
                <div>
                  <p className="text-sm text-gray-600 mb-1">ИНН</p>
                  <p className="text-gray-900 font-mono">{client.inn}</p>
                </div>
              )}
              {client.snils && (
                <div>
                  <p className="text-sm text-gray-600 mb-1">СНИЛС</p>
                  <p className="text-gray-900 font-mono">{client.snils}</p>
                </div>
              )}
              <div>
                <p className="text-sm text-gray-600 mb-1">Тип</p>
                <p className="text-gray-900">{client.type === 'before_court' ? 'До суда' : 'В суде'}</p>
              </div>
            </div>
          </div>

          {/* Обмен с Битрикс24 */}
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="font-semibold text-gray-900 mb-3">Обмен с Битрикс24</h3>
            <BitrixSyncStatus
              status={client.bitrix_sync_status}
              errorCode={client.bitrix_sync_error_code}
              isRetrying={retryClientBitrix.isPending}
              onRetry={() => retryClientBitrix.mutate(client.id, {
                onSuccess: () => toast.success('Клиент снова поставлен в очередь Битрикс24'),
                onError: () => toast.error('Не удалось повторить отправку клиента'),
              })}
            />
            {client.bitrix_deal_id && (
              <p className="mt-2 text-xs text-gray-500">Карточка сделки: {client.bitrix_deal_id}</p>
            )}
          </div>

          {/* Паспортные данные */}
          {(client.passport_series || client.passport_number) && (
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <CreditCard className="w-5 h-5" />
                Паспорт
              </h2>
              <div className="grid grid-cols-2 gap-4">
                {client.passport_series && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Серия</p>
                    <p className="text-gray-900 font-medium">{client.passport_series}</p>
                  </div>
                )}
                {client.passport_number && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Номер</p>
                    <p className="text-gray-900 font-medium">{client.passport_number}</p>
                  </div>
                )}
                {client.passport_issue_date && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Дата выдачи</p>
                    <p className="text-gray-900">{formatDate(client.passport_issue_date, tz)}</p>
                  </div>
                )}
                {client.passport_issued_by && (
                  <div className="col-span-2">
                    <p className="text-sm text-gray-600 mb-1">Выдан</p>
                    <p className="text-gray-900">{client.passport_issued_by}</p>
                  </div>
                )}
                {client.registration_address && (
                  <div className="col-span-2">
                    <p className="text-sm text-gray-600 mb-1">Адрес регистрации</p>
                    <p className="text-gray-900">{client.registration_address}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Судебная информация */}
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
              <FileText className="w-5 h-5" />
              Судебная информация
            </h2>
            {(client.arbitrage_court || client.case_number || client.court_procedure_date) && (
              <div className="grid grid-cols-2 gap-4">
                {client.arbitrage_court && (
                  <div className="col-span-2">
                    <p className="text-sm text-gray-600 mb-1">Арбитражный суд</p>
                    <p className="text-gray-900">{client.arbitrage_court}</p>
                  </div>
                )}
                {client.case_number && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Номер дела</p>
                    <p className="text-gray-900 font-mono">
                      <CaseArbitrLink caseNumber={client.case_number} />
                    </p>
                  </div>
                )}
                {client.court_procedure_date && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Дата процедуры</p>
                    <p className="text-gray-900">{formatDate(client.court_procedure_date, tz)}</p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 border-t border-gray-100 pt-4">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-sm text-gray-600">Арбитражный управляющий</p>
                {setClientManager.isPending && (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                )}
              </div>
              <CustomSelect
                value={client.arbitration_manager_id ?? ''}
                onChange={handleArbitrationManagerChange}
                options={arbitrationManagerOptions}
                placeholder="Не назначен"
                searchable
                disabled={setClientManager.isPending}
              />
              {selectedArbitrationManager && (
                <p className="mt-2 text-xs text-gray-500">
                  {[selectedArbitrationManager.sro, selectedArbitrationManager.phone, selectedArbitrationManager.email]
                    .filter(Boolean)
                    .join(' · ') || 'Данные не заполнены'}
                </p>
              )}
              {!selectedArbitrationManager && arbitrationManagerOptions.length <= 1 && (
                <p className="mt-2 text-xs text-gray-500">
                  Справочник пуст. Попросите супер-администратора заполнить его в настройках.
                </p>
              )}
            </div>
          </div>

          {/* Дата признания банкротом */}
          <div className="bg-gradient-to-br from-green-50 to-emerald-50 rounded-xl border-2 border-green-200 p-6">
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-green-600 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Calendar className="w-6 h-6 text-white" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">
                    Дата признания банкротом
                  </h3>
                  <p className="text-sm text-gray-600 mt-1">
                    Укажите дату вынесения судом определения о признании банкротом
                  </p>
                </div>
              </div>
            </div>

            {!isEditingBankruptcyDate ? (
              <div className="space-y-3">
                {bankruptcyDate ? (
                  <div className="bg-white rounded-lg border border-green-300 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-gray-600 mb-1">Дата определения суда:</p>
                        <p className="text-xl font-bold text-green-700">
                          {formatDateShort(bankruptcyDate, tz)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setTempBankruptcyDate(bankruptcyDate);
                            setIsEditingBankruptcyDate(true);
                          }}
                          className="p-2 text-green-600 hover:bg-green-100 rounded-lg transition-colors"
                        >
                          <Edit2 className="w-5 h-5" />
                        </button>
                        <button
                          onClick={() => {
                            updateClient.mutate(
                              { id: id!, data: { court_procedure_date: null } },
                              {
                                onSuccess: () => toast.success('Дата признания банкротом удалена'),
                                onError: () => toast.error('Ошибка удаления'),
                              },
                            );
                          }}
                          disabled={updateClient.isPending}
                          className="p-2 text-red-500 hover:bg-red-100 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setIsEditingBankruptcyDate(true)}
                    className="w-full px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors font-medium flex items-center justify-center gap-2"
                  >
                    <Plus className="w-5 h-5" />
                    Добавить дату признания банкротом
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-lg border border-green-300 p-4">
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Выберите дату определения суда
                    </label>
                    <DateInput
                      value={tempBankruptcyDate}
                      onChange={(val) => setTempBankruptcyDate(val)}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        if (!tempBankruptcyDate) return;
                        updateClient.mutate(
                          { id: id!, data: { court_procedure_date: tempBankruptcyDate } },
                          {
                            onSuccess: () => {
                              toast.success('Дата признания банкротом сохранена');
                              setIsEditingBankruptcyDate(false);
                              setTempBankruptcyDate('');
                            },
                            onError: () => toast.error('Ошибка сохранения'),
                          },
                        );
                      }}
                      disabled={!tempBankruptcyDate || updateClient.isPending}
                      className="flex-1 px-4 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      {updateClient.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      Сохранить
                    </button>
                    <button
                      onClick={() => {
                        setIsEditingBankruptcyDate(false);
                        setTempBankruptcyDate('');
                      }}
                      className="px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors font-medium flex items-center justify-center gap-2"
                    >
                      <X className="w-4 h-4" />
                      Отменить
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Status */}
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="font-semibold text-gray-900 mb-3">Статус</h3>
            <div className="mb-2">
              <StatusStageChip status={client.status} />
            </div>
            <span className={`inline-flex items-center px-3 py-2 text-sm font-medium rounded-lg border ${statusColor}`}>
              {statusLabel}
            </span>

            {!showStatusChange ? (
              <button
                onClick={() => {
                  setNewStatus('');
                  setStatusComment('');
                  setShowStatusChange(true);
                }}
                className="mt-4 w-full px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 hover:bg-gray-100 transition-colors flex items-center justify-center gap-2"
              >
                <BarChart3 className="w-4 h-4" />
                Изменить статус
              </button>
            ) : (
              <div className="mt-4 space-y-3">
                <CustomSelect
                  value={newStatus}
                  onChange={(value) => {
                    setNewStatus(value);
                    setStatusComment('');
                  }}
                  groups={statusGroups}
                  placeholder="Выберите новый статус"
                />
                {statusGroups.length === 0 && (
                  <p className="text-xs text-gray-500">
                    Список статусов не загрузился.
                  </p>
                )}
                {selectedStatusEntry && (
                  <div className="rounded-lg bg-gray-50 p-3">
                    <p className="text-xs leading-relaxed text-gray-600">
                      {selectedStatusEntry.description}
                    </p>
                  </div>
                )}
                {commentRequired && (
                  <div>
                    <label
                      htmlFor="status-comment"
                      className="mb-1 block text-sm font-medium text-gray-700"
                    >
                      {getStatusCommentLabel(newStatus)}{' '}
                      <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      id="status-comment"
                      value={statusComment}
                      onChange={(event) => setStatusComment(event.target.value)}
                      rows={3}
                      className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      placeholder={getStatusCommentLabel(newStatus)}
                    />
                    <p className="mt-1 text-xs text-gray-500">
                      Без комментария сохранить статус нельзя.
                    </p>
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={handleStatusChange}
                    disabled={updateClient.isPending || !canSaveStatus}
                    className="flex-1 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    {updateClient.isPending ? 'Сохранение...' : 'Сохранить'}
                  </button>
                  <button
                    onClick={() => {
                      setShowStatusChange(false);
                      setNewStatus('');
                      setStatusComment('');
                    }}
                    className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    Отмена
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Начисления */}
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <DollarSign className="w-5 h-5" />
                Начисления
              </h3>
            </div>
            {clientFees.length === 0 ? (
              <div className="text-center py-8">
                <DollarSign className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                <p className="text-sm text-gray-500">Нет начислений</p>
              </div>
            ) : (
              <div className="space-y-3">
                {clientFees.map((fee: { id: string; base_amount?: number; discount_amount?: number; amount: number; status: string; due_date: string | null; paid_at: string | null; created_at: string }) => {
                  const statusCfg = fee.status === 'promo_free'
                    ? { label: 'Бесплатно по предложению', color: 'bg-emerald-100 text-emerald-700 border-emerald-300' }
                    : fee.status === 'paid'
                      ? { label: 'Оплачено', color: 'bg-green-100 text-green-700 border-green-300' }
                      : fee.status === 'overdue'
                        ? { label: 'Просрочено', color: 'bg-red-100 text-red-700 border-red-300' }
                        : { label: 'Ожидает оплаты', color: 'bg-yellow-100 text-yellow-700 border-yellow-300' };
                  return (
                    <div key={fee.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <div>
                        {fee.status === 'promo_free' ? (
                          <p className="text-sm font-medium text-emerald-700">
                            <span className="text-xs text-gray-400 line-through mr-2">
                              {((fee.base_amount ?? 0) / 100).toLocaleString('ru-RU')} ₽
                            </span>
                            0 ₽
                          </p>
                        ) : (
                          <p className="text-sm font-medium text-gray-900">
                            {(fee.amount / 100).toLocaleString('ru-RU')} ₽
                          </p>
                        )}
                        <p className="text-xs text-gray-500">
                          {fee.due_date ? `Срок: ${formatDateShort(fee.due_date, tz)}` : 'Срок не установлен'}
                          {fee.paid_at ? ` · Оплачено ${formatDateShort(fee.paid_at, tz)}` : ''}
                        </p>
                      </div>
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${statusCfg.color}`}>
                        {statusCfg.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Документы */}
          <div id="client-files" className="bg-white rounded-xl border border-gray-200 p-6 scroll-mt-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 grow basis-56">
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  <FileText className="w-5 h-5 shrink-0" />
                  Первоначальные документы
                  {clientFiles.length > 0 ? (
                    <span className="ml-1 px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-600 rounded-full">
                      {clientFiles.length}
                    </span>
                  ) : null}
                </h3>
                <p className="mt-1 text-xs text-gray-500">
                  Загруженные здесь файлы сразу видны партнёру и синхронизируются с Битрикс24.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ALLOWED_FILE_EXTENSIONS.join(',')}
                onChange={handleUploadForPartner}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={upload.isUploading}
                className="ml-auto inline-flex shrink-0 max-w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 max-sm:w-full"
              >
                {upload.isUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {upload.isUploading ? 'Загрузка…' : 'Загрузить для партнёра'}
              </button>
            </div>
            <UploadProgressBanner
              phase={upload.state.phase}
              total={upload.state.total}
              done={upload.state.done}
              percent={upload.state.percent}
              failedCount={upload.state.failed.length}
              failures={describeFailedUploads(upload.state.failed)}
              etaSeconds={upload.state.etaSeconds}
              onRetry={upload.retry}
              onDismiss={upload.dismiss}
            />
            {upload.state.phase === 'uploading' ? (
              <UploadPendingList
                files={upload.state.items}
                statuses={upload.state.statuses}
                percents={upload.state.percents}
              />
            ) : isFilesLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
              </div>
            ) : clientFiles.length === 0 ? (
              <div className="text-center py-8">
                <FileText className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                <p className="text-sm text-gray-500">Документы не загружены</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
                {clientFiles.map((file: UploadedFileResponse) => {
                  const Icon = getFileIcon(file.mime_type);
                  return (
                    <div
                      key={file.file_id}
                      className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors group"
                    >
                      <Icon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {file.filename}
                        </p>
                        <p className="text-xs text-gray-500">
                          {DOC_TYPE_LABELS[file.document_type] || file.document_type}
                          {' · '}
                          {formatFileSize(file.size)}
                          {' · '}
                          {formatDateShort(file.created_at, tz)}
                        </p>
                        <div className="mt-2">
                          <BitrixSyncStatus
                            compact
                            status={file.bitrix_sync_status}
                            errorCode={file.bitrix_sync_error_code}
                            isRetrying={retryFileMutation.isPending && retryFileMutation.variables === file.file_id}
                            onRetry={() => retryFileMutation.mutate(file.file_id)}
                          />
                        </div>
                      </div>
                      <a
                        href={file.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 text-gray-400 hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Открыть"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      <a
                        href={file.url}
                        download={file.filename}
                        className="p-1.5 text-gray-400 hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Скачать"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                      <DocumentDeleteButton file={file} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {clientTaskFiles.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <div className="mb-4">
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  <FileText className="w-5 h-5" />
                  Документы из задач
                  <span className="ml-1 px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-600 rounded-full">
                    {clientTaskFiles.length}
                  </span>
                </h3>
                <p className="mt-1 text-xs text-gray-500">
                  Файлы загружены в задачах и автоматически видны здесь — это один и тот же документ.
                </p>
              </div>
              <div className="space-y-2">
                {clientTaskFiles.map((file) => {
                  const Icon = getFileIcon(file.mime_type);
                  return (
                    <div key={file.id} className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                      <Icon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">{file.original_name}</p>
                        <p className="text-xs text-gray-500">
                          {formatFileSize(file.size)} · {formatDateShort(file.created_at, tz)}
                        </p>
                        {file.task_title && (
                          <Link
                            to={`/admin/tasks/${file.task_id}`}
                            className="mt-1 inline-block text-xs font-medium text-blue-600 hover:text-blue-700"
                          >
                            Задача: {file.task_title}
                          </Link>
                        )}
                      </div>
                      <DownloadTaskFileButton file={file} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {canEditClientData && isEditModalOpen ? (
        <AdminClientEditModal client={client} onClose={() => setIsEditModalOpen(false)} />
      ) : null}
    </div>
  );
}
