export default { Workbook: class { constructor() { throw Object.assign(new Error('Namunada Excel fayllari ishlamaydi'), { statusCode: 400 }); } } };
