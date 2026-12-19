package postgres

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nvr/backend/internal/domain"
)

var (
	ErrCatalogVendorCodeTaken = errors.New("производитель с таким кодом уже существует")
	ErrCatalogVendorNotFound  = errors.New("производитель не найден")
	ErrCatalogVendorSystem    = errors.New("системного производителя нельзя удалить")
	ErrCatalogModelNameTaken  = errors.New("модель с таким названием уже существует у этого производителя")
	ErrCatalogModelNotFound   = errors.New("модель не найдена")
)

type CameraCatalogRepo struct {
	db *pgxpool.Pool
}

func NewCameraCatalogRepo(db *pgxpool.Pool) *CameraCatalogRepo {
	return &CameraCatalogRepo{db: db}
}

// ListVendors возвращает всех производителей вместе с их моделями и итоговыми
// (объединёнными) параметрами подключения каждой модели.
func (r *CameraCatalogRepo) ListVendors(ctx context.Context) ([]domain.CameraCatalogVendor, error) {
	rows, err := r.db.Query(ctx, `
		SELECT id, code, name, connection_format,
		       rtsp_main_template, rtsp_sub_template, rtsp_default_port,
		       default_username, default_channel, monitor_method,
		       supports_ssh, ssh_port, supports_web, web_protocol, web_port, web_path,
		       notes, is_system
		FROM camera_vendors
		ORDER BY is_system DESC, name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	vendors := []domain.CameraCatalogVendor{}
	indexByID := map[string]int{}
	for rows.Next() {
		var v domain.CameraCatalogVendor
		var id uuid.UUID
		if err := rows.Scan(
			&id, &v.Code, &v.Name, &v.ConnectionFormat,
			&v.RTSPMainTemplate, &v.RTSPSubTemplate, &v.RTSPDefaultPort,
			&v.DefaultUsername, &v.DefaultChannel, &v.MonitorMethod,
			&v.SupportsSSH, &v.SSHPort, &v.SupportsWeb, &v.WebProtocol, &v.WebPort, &v.WebPath,
			&v.Notes, &v.IsSystem,
		); err != nil {
			return nil, err
		}
		v.ID = id.String()
		v.Models = []domain.CameraCatalogModel{}
		indexByID[v.ID] = len(vendors)
		vendors = append(vendors, v)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	mRows, err := r.db.Query(ctx, `
		SELECT id, vendor_id, name, connection_format,
		       rtsp_main_template, rtsp_sub_template, rtsp_default_port,
		       default_username, default_channel, monitor_method,
		       supports_ssh, ssh_port, supports_web, web_protocol, web_port, web_path,
		       notes
		FROM camera_models
		ORDER BY name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer mRows.Close()

	for mRows.Next() {
		var m domain.CameraCatalogModel
		var id, vid uuid.UUID
		if err := mRows.Scan(
			&id, &vid, &m.Name, &m.ConnectionFormat,
			&m.RTSPMainTemplate, &m.RTSPSubTemplate, &m.RTSPDefaultPort,
			&m.DefaultUsername, &m.DefaultChannel, &m.MonitorMethod,
			&m.SupportsSSH, &m.SSHPort, &m.SupportsWeb, &m.WebProtocol, &m.WebPort, &m.WebPath,
			&m.Notes,
		); err != nil {
			return nil, err
		}
		m.ID = id.String()
		m.VendorID = vid.String()
		if idx, ok := indexByID[m.VendorID]; ok {
			m.Effective = domain.MergeCameraProfile(vendors[idx], m)
			vendors[idx].Models = append(vendors[idx].Models, m)
		}
	}
	return vendors, mRows.Err()
}

func (r *CameraCatalogRepo) GetVendorByID(ctx context.Context, id uuid.UUID) (*domain.CameraCatalogVendor, error) {
	vendors, err := r.ListVendors(ctx)
	if err != nil {
		return nil, err
	}
	target := id.String()
	for i := range vendors {
		if vendors[i].ID == target {
			return &vendors[i], nil
		}
	}
	return nil, ErrCatalogVendorNotFound
}

func (r *CameraCatalogRepo) CreateVendor(ctx context.Context, v *domain.CameraCatalogVendor) (*domain.CameraCatalogVendor, error) {
	var id uuid.UUID
	err := r.db.QueryRow(ctx, `
		INSERT INTO camera_vendors (
			code, name, connection_format,
			rtsp_main_template, rtsp_sub_template, rtsp_default_port,
			default_username, default_channel, monitor_method,
			supports_ssh, ssh_port, supports_web, web_protocol, web_port, web_path,
			notes, is_system
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, false
		) RETURNING id
	`,
		v.Code, v.Name, v.ConnectionFormat,
		v.RTSPMainTemplate, v.RTSPSubTemplate, v.RTSPDefaultPort,
		v.DefaultUsername, v.DefaultChannel, v.MonitorMethod,
		v.SupportsSSH, v.SSHPort, v.SupportsWeb, v.WebProtocol, v.WebPort, v.WebPath,
		v.Notes,
	).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrCatalogVendorCodeTaken
		}
		return nil, err
	}
	return r.GetVendorByID(ctx, id)
}

func (r *CameraCatalogRepo) UpdateVendor(ctx context.Context, id uuid.UUID, v *domain.CameraCatalogVendor) (*domain.CameraCatalogVendor, error) {
	tag, err := r.db.Exec(ctx, `
		UPDATE camera_vendors SET
			name = $2,
			connection_format = $3,
			rtsp_main_template = $4,
			rtsp_sub_template = $5,
			rtsp_default_port = $6,
			default_username = $7,
			default_channel = $8,
			monitor_method = $9,
			supports_ssh = $10,
			ssh_port = $11,
			supports_web = $12,
			web_protocol = $13,
			web_port = $14,
			web_path = $15,
			notes = $16,
			updated_at = now()
		WHERE id = $1
	`,
		id, v.Name, v.ConnectionFormat,
		v.RTSPMainTemplate, v.RTSPSubTemplate, v.RTSPDefaultPort,
		v.DefaultUsername, v.DefaultChannel, v.MonitorMethod,
		v.SupportsSSH, v.SSHPort, v.SupportsWeb, v.WebProtocol, v.WebPort, v.WebPath,
		v.Notes,
	)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrCatalogVendorNotFound
	}
	return r.GetVendorByID(ctx, id)
}

func (r *CameraCatalogRepo) DeleteVendor(ctx context.Context, id uuid.UUID) error {
	var isSystem bool
	err := r.db.QueryRow(ctx, `SELECT is_system FROM camera_vendors WHERE id = $1`, id).Scan(&isSystem)
	if err != nil {
		return ErrCatalogVendorNotFound
	}
	if isSystem {
		return ErrCatalogVendorSystem
	}
	_, err = r.db.Exec(ctx, `DELETE FROM camera_vendors WHERE id = $1 AND is_system = false`, id)
	return err
}

func (r *CameraCatalogRepo) CreateModel(ctx context.Context, vendorID uuid.UUID, m *domain.CameraCatalogModel) (*domain.CameraCatalogVendor, error) {
	if _, err := r.GetVendorByID(ctx, vendorID); err != nil {
		return nil, err
	}
	_, err := r.db.Exec(ctx, `
		INSERT INTO camera_models (
			vendor_id, name, connection_format,
			rtsp_main_template, rtsp_sub_template, rtsp_default_port,
			default_username, default_channel, monitor_method,
			supports_ssh, ssh_port, supports_web, web_protocol, web_port, web_path,
			notes
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
		)
	`,
		vendorID, m.Name, m.ConnectionFormat,
		m.RTSPMainTemplate, m.RTSPSubTemplate, m.RTSPDefaultPort,
		m.DefaultUsername, m.DefaultChannel, m.MonitorMethod,
		m.SupportsSSH, m.SSHPort, m.SupportsWeb, m.WebProtocol, m.WebPort, m.WebPath,
		m.Notes,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrCatalogModelNameTaken
		}
		return nil, err
	}
	return r.GetVendorByID(ctx, vendorID)
}

func (r *CameraCatalogRepo) UpdateModel(ctx context.Context, id uuid.UUID, m *domain.CameraCatalogModel) (*domain.CameraCatalogVendor, error) {
	var vendorID uuid.UUID
	err := r.db.QueryRow(ctx, `
		UPDATE camera_models SET
			name = $2,
			connection_format = $3,
			rtsp_main_template = $4,
			rtsp_sub_template = $5,
			rtsp_default_port = $6,
			default_username = $7,
			default_channel = $8,
			monitor_method = $9,
			supports_ssh = $10,
			ssh_port = $11,
			supports_web = $12,
			web_protocol = $13,
			web_port = $14,
			web_path = $15,
			notes = $16,
			updated_at = now()
		WHERE id = $1
		RETURNING vendor_id
	`,
		id, m.Name, m.ConnectionFormat,
		m.RTSPMainTemplate, m.RTSPSubTemplate, m.RTSPDefaultPort,
		m.DefaultUsername, m.DefaultChannel, m.MonitorMethod,
		m.SupportsSSH, m.SSHPort, m.SupportsWeb, m.WebProtocol, m.WebPort, m.WebPath,
		m.Notes,
	).Scan(&vendorID)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrCatalogModelNameTaken
		}
		return nil, ErrCatalogModelNotFound
	}
	return r.GetVendorByID(ctx, vendorID)
}

func (r *CameraCatalogRepo) DeleteModel(ctx context.Context, id uuid.UUID) error {
	tag, err := r.db.Exec(ctx, `DELETE FROM camera_models WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrCatalogModelNotFound
	}
	return nil
}
